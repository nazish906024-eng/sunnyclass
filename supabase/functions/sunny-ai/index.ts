import { serve } from "https://deno.land/std@0.224.0/http/server.ts";

const PROJECT_ID = "sunnyclassdrive-58e61";
const MAX_MESSAGE_CHARS = 4000;
const MAX_HISTORY_MESSAGES = 12;
const DAILY_LIMIT = 30;
const MODEL = Deno.env.get("OPENAI_MODEL") || "gpt-5.5";

function responseJson(body: Record<string, unknown>, status: number, origin: string) {
  return Response.json(body, {
    status,
    headers: {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Headers": "authorization, content-type",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Vary": "Origin",
      "Cache-Control": "no-store"
    }
  });
}

serve(async (req) => {
  const origin = req.headers.get("Origin") || "";
  const allowedOrigins = (Deno.env.get("ALLOWED_ORIGINS") || "")
    .split(",").map(value => value.trim()).filter(Boolean);
  if (!origin || !allowedOrigins.includes(origin)) {
    return new Response("Origin not allowed.", { status: 403, headers: { "Vary": "Origin" } });
  }
  if (req.method === "OPTIONS") {
    return new Response("ok", {
      headers: {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Headers": "authorization, content-type",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Vary": "Origin"
      }
    });
  }
  if (req.method !== "POST") return responseJson({ error: "Method not allowed." }, 405, origin);

  try {
    const apiKey = Deno.env.get("OPENAI_API_KEY");
    const firebaseApiKey = Deno.env.get("FIREBASE_WEB_API_KEY");
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!apiKey || !firebaseApiKey || !supabaseUrl || !serviceRoleKey) {
      return responseJson({ error: "Sunny AI is not fully configured yet. Ask the site administrator to finish setup." }, 503, origin);
    }

    const authorization = req.headers.get("Authorization") || "";
    const tokenMatch = authorization.match(/^Bearer\s+(.+)$/i);
    if (!tokenMatch) return responseJson({ error: "Please sign in to use Sunny AI." }, 401, origin);
    const verified = await fetch("https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" + encodeURIComponent(firebaseApiKey), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken: tokenMatch[1] })
    });
    if (!verified.ok) return responseJson({ error: "Your sign-in has expired. Please sign in again." }, 401, origin);
    const verifiedData = await verified.json();
    const user = verifiedData.users?.[0];
    if (!user || user.disabled || !user.localId) return responseJson({ error: "This account cannot use Sunny AI." }, 403, origin);

    const rawBody = await req.text();
    if (rawBody.length > 30000) return responseJson({ error: "That conversation is too long. Start a new chat and try again." }, 413, origin);
    let body: Record<string, unknown>;
    try { body = JSON.parse(rawBody); } catch { return responseJson({ error: "Invalid request format." }, 400, origin); }

    const mode = body.mode;
    if (mode !== "general" && mode !== "tutor") return responseJson({ error: "Choose a valid Sunny AI mode." }, 400, origin);
    const messages = body.messages;
    if (!Array.isArray(messages) || messages.length < 1 || messages.length > MAX_HISTORY_MESSAGES) {
      return responseJson({ error: "Start a new chat and send your question again." }, 400, origin);
    }
    const safeMessages: Array<{ role: "user" | "assistant"; content: string }> = [];
    for (const item of messages) {
      if (!item || typeof item !== "object") return responseJson({ error: "Invalid chat message." }, 400, origin);
      const message = item as Record<string, unknown>;
      if ((message.role !== "user" && message.role !== "assistant") ||
          typeof message.content !== "string" ||
          !message.content.trim() || message.content.length > MAX_MESSAGE_CHARS) {
        return responseJson({ error: "Each message must be under 4,000 characters." }, 400, origin);
      }
      safeMessages.push({ role: message.role, content: message.content.trim() });
    }
    if (safeMessages[safeMessages.length - 1].role !== "user") {
      return responseJson({ error: "Send a new question to continue." }, 400, origin);
    }

    let instructions = "You are Sunny AI, a helpful assistant for a school community. Use clear, age-appropriate language suitable for secondary-school students. Be respectful, encouraging, and concise. Explain concepts accurately, admit uncertainty, and never invent textbook quotations or facts. Do not ask for passwords, contact details, precise location, or other private information. Avoid graphic or explicit content. For dangerous or high-stakes topics, give brief safety-focused information and encourage help from a trusted adult or qualified professional. Do not complete academic dishonesty; help the learner understand and produce their own work.";
    if (mode === "tutor") {
      const className = body.className;
      const subject = body.subject;
      const allowedClasses = ["Class 9", "Class 10"];
      const allowedSubjects = ["Mathematics", "Science", "English", "Hindi", "Social Science"];
      if (typeof className !== "string" || !allowedClasses.includes(className) ||
          typeof subject !== "string" || !allowedSubjects.includes(subject)) {
        return responseJson({ error: "Choose Class 9 or Class 10 and a supported subject." }, 400, origin);
      }
      instructions += " You are now the SunnyClass school tutor for " + className + ", subject " + subject + ". Keep explanations aligned with a typical school-level curriculum without claiming a specific board unless the learner says which one. Teach step by step, define important terms, show working for maths/science problems, use simple examples, and finish with a short check-your-understanding question when helpful. If a question is outside this subject, gently guide the learner back or explain briefly.";
    } else {
      instructions += " You are in General AI mode. Help with everyday learning, explanations, planning, writing feedback, ideas, and language support while keeping answers suitable for a school audience.";
    }

    // Atomic per-user daily quota. Fails closed if the administrator has not applied the SQL setup.
    const quota = await fetch(supabaseUrl + "/rest/v1/rpc/consume_sunny_ai_quota", {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + serviceRoleKey,
        "apikey": serviceRoleKey,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ p_user_id: user.localId, p_daily_limit: DAILY_LIMIT })
    });
    if (!quota.ok) {
      console.error("Sunny AI quota check failed:", quota.status, (await quota.text()).slice(0, 500));
      return responseJson({ error: "Sunny AI usage protection is not configured. Ask the site administrator to complete the database setup." }, 503, origin);
    }
    const allowed = await quota.json();
    if (allowed !== true) return responseJson({ error: "You've reached today's Sunny AI limit of 30 messages. Please try again tomorrow." }, 429, origin);

    const openaiResponse = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + apiKey,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: MODEL,
        instructions,
        input: safeMessages,
        max_output_tokens: 700,
        store: false
      })
    });
    const data = await openaiResponse.json().catch(() => ({}));
    if (!openaiResponse.ok) {
      console.error("OpenAI Responses API error:", openaiResponse.status, data.error?.type || data.error?.code || "unknown");
      if (openaiResponse.status === 429) return responseJson({ error: "Sunny AI is busy right now or its API usage limit has been reached. Please try again later." }, 429, origin);
      if (openaiResponse.status === 401 || openaiResponse.status === 403) return responseJson({ error: "The OpenAI connection needs attention. Ask the site administrator to check the API key and project access." }, 503, origin);
      return responseJson({ error: "Sunny AI couldn't complete that request. Please try again." }, 502, origin);
    }

    const reply = typeof data.output_text === "string" ? data.output_text.trim() :
      (data.output || []).flatMap((item: Record<string, unknown>) =>
        item.type === "message" && Array.isArray(item.content)
          ? item.content.filter((part: Record<string, unknown>) => part.type === "output_text").map((part: Record<string, unknown>) => part.text)
          : []
      ).join("\n").trim();
    if (!reply) return responseJson({ error: "Sunny AI returned no text. Please try asking in a different way." }, 502, origin);
    return responseJson({ reply }, 200, origin);
  } catch (error) {
    console.error("Sunny AI function error:", error);
    return responseJson({ error: "A temporary server problem occurred. Please try again." }, 500, origin);
  }
});
