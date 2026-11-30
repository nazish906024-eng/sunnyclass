# SunnyClassDrive — authenticated uploads, public downloads

## Access behavior
- Anyone can browse the library and download public files without signing in.
- Users must sign in with Firebase before uploading.
- New uploads are stored in the public Supabase Storage bucket named `school-files`.
- Existing Firebase Storage links may remain in the library; new uploads use Supabase.

## 1. Firebase Authentication
In Firebase Console → Authentication → Sign-in method, enable the providers you want to offer:
- **Email/Password** for email sign-in, account creation, and password reset.
- **Google** for Google sign-in.
- **Phone** for OTP sign-in. Configure the required phone-auth settings and authorized domains.

In Firebase Console → Authentication → Settings → Authorized domains, add your GitHub Pages host:
`nazish906024-eng.github.io`

## 2. Firestore rules
Publish the rules from `firestore.rules` in Firebase Console → Firestore Database → Rules. They allow public reads, authenticated uploads tied to the signed-in user's UID, and rename/delete operations by the file owner or configured administrator.

## 3. Supabase Storage bucket
In Supabase Dashboard → Storage, create a bucket named **school-files** and mark it **Public**. Do not create anonymous upload policies. Public access is needed for reading/downloading; the Edge Function performs uploads using its server-side service-role key.

## 4. Deploy the Supabase Edge Function
The function source is `supabase/functions/upload-file/index.ts`. Deploy it with the name `upload-file`. In the function settings, turn **Verify JWT OFF** because this function validates the Firebase ID token itself.

Set these Edge Function secrets in Supabase:
- `FIREBASE_WEB_API_KEY`: the Firebase web API key already present in `app.js`.
- `SUPABASE_URL`: `https://vwewwowlpaqdtutyniou.supabase.co`.
- `SUPABASE_SERVICE_ROLE_KEY`: your Supabase service-role/secret key. Store it only in Supabase Function Secrets. Never put it in `app.js`, GitHub, or a public message.

CLI commands (run locally from the repository folder):
```bash
supabase functions deploy upload-file --no-verify-jwt
supabase secrets set FIREBASE_WEB_API_KEY=YOUR_FIREBASE_WEB_API_KEY SUPABASE_URL=https://vwewwowlpaqdtutyniou.supabase.co SUPABASE_SERVICE_ROLE_KEY=YOUR_SUPABASE_SERVICE_ROLE_KEY
```
Replace placeholders in your own terminal. Do not share the service-role key.

## 5. Deploy the delete function
The source is `supabase/functions/delete-file/index.ts`. Deploy it with JWT verification OFF; it validates the Firebase ID token itself. It uses the existing `FIREBASE_WEB_API_KEY`, `SUPABASE_URL`, and `SUPABASE_SERVICE_ROLE_KEY` secrets.

```bash
supabase functions deploy delete-file --no-verify-jwt
```

Also publish the updated `firestore.rules` in Firebase Console → Firestore Database → Rules. Without the updated rules, rename and metadata deletion will be rejected.

## 6. Test
1. Open SunnyClassDrive and sign in with an enabled provider.
2. Upload a small PDF.
3. Check that it appears in the library.
4. Open the site in a private browser window; the file should appear and download without signing in.

**Important:** GitHub Pages only hosts the static website. Updating the Edge Function source in GitHub does not deploy it to Supabase; the function must be deployed separately.


## 7. Rename files and administrator access
The repository includes a `rename-file` Edge Function. It copies the object to a new Storage path, updates the Firestore metadata, then removes the old object. Deploy it with Verify JWT OFF, just like the other functions.

Set `ADMIN_FIREBASE_UID` in Supabase Edge Function Secrets to the administrator's Firebase Authentication UID. Replace `PzIm63AR4yZg3yqB5RjecaJ5D4J2` in both `app.js` and `firestore.rules` with that same UID. Then publish `firestore.rules` in Firebase Console. The UID is an identifier, not a password; never put any service-role key in website code.

The administrator will see Rename and Delete controls on every file. Other signed-in users can manage only files they uploaded. The Edge Functions independently check the administrator UID, so changing the browser-side value alone does not grant admin permissions.

Deploy:
```bash
supabase functions deploy rename-file --no-verify-jwt
supabase functions deploy delete-file --no-verify-jwt
```


Admin Firebase Auth UID configured in the app and Firestore rules: `PzIm63AR4yZg3yqB5RjecaJ5D4J2`. Also add this exact value as the Supabase Edge Function secret named `ADMIN_FIREBASE_UID`.


## 8. Sunny AI (OpenAI) setup
Sunny AI uses the OpenAI Responses API from a Supabase Edge Function. The browser never receives the OpenAI API key. The chat requires an existing Firebase sign-in.

### Apply the usage-limit database setup
In Supabase Dashboard → SQL Editor, open a new query, paste the complete contents of `supabase/migrations/20261130000000_ai_rate_limits.sql`, and run it. This creates a private usage table and an atomic limit of 30 AI messages per signed-in user per UTC day. The table is not readable by website visitors.

### Configure Supabase Edge Function secrets
In Supabase Dashboard → Edge Functions → Secrets, add:
- `OPENAI_API_KEY`: the OpenAI API key created by the adult site administrator.
- `OPENAI_MODEL`: optional; defaults to `gpt-5.5`.
- `ALLOWED_ORIGINS`: comma-separated exact website origins, with no trailing slash. Include the production SunnyClass URL and the exact Netlify deploy-preview URL shown for the AI chat pull request.
- Keep the existing `FIREBASE_WEB_API_KEY`, `SUPABASE_URL`, and `SUPABASE_SERVICE_ROLE_KEY` secrets already used by the other SunnyClass functions.

Never put the OpenAI key or Supabase service-role key in `ai.html`, `app.js`, GitHub, or a public message. Do not share either key in chat. An adult administrator should manage the API account, spending limits, and secret configuration.

### Deploy the new function when approved
The function source is `supabase/functions/sunny-ai/index.ts`. Deploy it with Supabase JWT verification OFF because it verifies the Firebase ID token itself:
```bash
supabase functions deploy sunny-ai --no-verify-jwt
```
The SQL setup and function deployment are separate from publishing the website. The AI page will show a setup message until both are configured.

### Sunny AI behavior
- General AI and Class 9/10 Tutor (Mathematics, Science, English, Hindi, Social Science).
- Requires a Firebase-signed-in user.
- Limits each user to 30 requests per UTC day.
- Sends at most 12 recent chat messages per request and does not store OpenAI Responses API conversation state.
- The site displays a reminder not to share private information.
