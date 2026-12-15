# Putting the Studio panel online (Stage 2)

**Result:** your dashboard at **https://admin.brandsbykasun.com**, locked behind "Sign in with Google" (only your account gets in), showing **live** visitors, views per project, speed and file counts.
**Cost:** $0. No card is needed anywhere.
**Time:** about 30 minutes, mostly in two websites.

**Who does what:** you do every sign-in, and you paste the **two secret keys** yourself. Claude never sees or types them. Claude can do the rest in the browser pane while you're signed in, and will log every Cloudflare change in CLAUDE.md.

---

## Part A — Google sign-in (you, about 10 min)

This creates the "Sign in with Google" button for the panel.

1. Go to **console.cloud.google.com** and sign in with **brandsbykasun@gmail.com**.
2. Make a project: click the project menu at the top → **New project** → name it **Studio panel** → **Create**. Then select it.
3. Left menu → **APIs & Services → OAuth consent screen** (Google may call it **Google Auth Platform → Branding**) → **Get started**:
   - App name: **Studio panel**
   - Support email: your Gmail
   - Audience: **External**
   - Contact email: your Gmail
   - Then **Create**.
4. **Audience → Test users → Add users:** your Gmail. (In "Testing" mode only listed people can sign in, which is exactly what we want. Nothing needs Google review.)
5. **Clients → Create client:**
   - Application type: **Web application**
   - Name: **Studio panel**
   - **Authorised redirect URIs → Add URI:** `https://admin.brandsbykasun.com/auth/callback`
   - **Create.**
6. Google shows a **Client ID** and a **Client secret**. Keep that window open for Part C.
   - The Client ID is not secret; you can paste it in the chat.
   - **The Client secret is secret: don't paste it in the chat.**

## Part B — a read-only Cloudflare key for the figures (you, about 3 min)

1. Sign in at **dash.cloudflare.com**.
2. Top-right person icon → **My Profile → API Tokens → Create Token → Custom token → Get started**:
   - Token name: **Studio panel analytics (read-only)**
   - Permissions: **Account → Account Analytics → Read**
   - Account resources: **Include → your account**
3. **Continue to summary → Create Token.** Copy the token. It's shown once. **Don't paste it in the chat.**

## Part C — the panel itself (Claude, with you signed in to Cloudflare in the browser pane)

1. **Workers & Pages → Create → Worker:**
   - Name it `studio-panel`, then **Deploy** the starter.
   - **Edit code:** replace everything with `panel/worker.js`, then **Deploy**.
2. **Settings → Domains & Routes → Add → Custom domain:** `admin.brandsbykasun.com`. Cloudflare adds the DNS record itself.
3. **Settings → Variables and Secrets.** Claude adds these as **Text**:
   - `GOOGLE_CLIENT_ID`: from Part A
   - `ALLOWED_EMAIL`: brandsbykasun@gmail.com
   - `ACCOUNT_ID`: the account ID
   - `SITE_TAG`: shown under **Web Analytics → brandsbykasun.com → Manage site**
4. **You** add these as **Secret** (Claude steps away from the keyboard):
   - `GOOGLE_CLIENT_SECRET`: from Part A
   - `CF_API_TOKEN`: from Part B
5. Open **https://admin.brandsbykasun.com**, sign in with Google, and check that the labels say **Live**.
6. Claude records everything in CLAUDE.md:
   - **Cloudflare log:** the new Worker, the custom domain and its DNS record
   - **Setup snapshot**
   - **Decision log**

## If something goes wrong

- **The page lists missing settings.** Add the names it shows (Part C, steps 3–4).
- **"That Google account can't open this panel."** You signed in with a different Google account. Use brandsbykasun@gmail.com.
- **A section still says "Sample".** The panel's sidebar names the section. Its figures haven't arrived yet: new sites need a day or two of visits, and Claude can adjust that query.
- **To turn the panel off:** Workers & Pages → `studio-panel` → Settings → delete the Worker. The public site is not affected at all.
- **Yearly:** nothing expires on its own. If you ever delete the Cloudflare token, the analytics show "Sample" again until a new token is added.
