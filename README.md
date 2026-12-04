# Photo-Fortress

# Cloud Vault Gallery — Multi-Drive Original-Quality Web App

A mobile-first, glassmorphic private cloud photo gallery with **Dark (Starfield)** and **Light (Aurora)** themes, **password protection** for friends, **100% original-quality viewing & downloading**, and **automatic multi-Gmail Google Drive storage scaling** (15 GB free per Gmail account = **150 GB – 225+ GB free lifetime storage**).

---

## Included Files

| File | Purpose |
| :--- | :--- |
| `index.html` | Main mobile-first web app (Lock Screen, Gallery Grid, Full-Screen Lightbox, Admin Center) |
| `style.css` | Obsidian Dark (60fps starfield) & Pearl Light (animated aurora) glassmorphism UI |
| `app.js` | Multi-Drive auto-failover upload engine, SHA-256 password security, touch swipe/zoom lightbox |
| `config.js` | Your Firebase Realtime Database credentials |
| `drive-node-script.gs` | Google Apps Script bridge you paste into each of your 10–15 Gmail accounts |
| `manifest.json` & `sw.js` | Progressive Web App (PWA) support so mobile users can install it to their Home Screen |

---

## Step 1: Set Up Your Free Lifetime Database (Firebase)

1. Go to [Firebase Console](https://console.firebase.google.com/) and click **Add project** (e.g., `cloud-vault-gallery`).
2. Disable Google Analytics (optional) and click **Create project**.
3. In the left sidebar, go to **Build → Realtime Database** and click **Create Database**.
4. Choose any server location, select **Start in test mode**, and click **Enable**.
5. Copy your **Database URL** (looks like `https://cloud-vault-gallery-default-rtdb.firebaseio.com`).
6. *(Recommended Security Rule)*: Open the **Rules** tab in Realtime Database and paste these rules so your vault settings and gallery stay structured:
   ```json
   {
     "rules": {
       "vault": {
         ".read": true,
         ".write": true
       }
     }
   }
   ```
7. Open `config.js` in this folder and paste your `databaseURL` (or simply paste it on the app's **First-Time Setup Screen** when you open the website!).

---

## Step 2: Set Up Your 15 GB Gmail Storage Nodes (Repeat for 1–15 Gmail Accounts)

Each Gmail account gives you **15 GB free**. Deploy this tiny script on as many Gmail accounts as you want:

1. Sign into **Gmail Account #1** and open [script.google.com](https://script.google.com/).
2. Click **New Project** (top left).
3. Delete any default `myFunction()` code inside `Code.gs`.
4. Open `drive-node-script.gs` from this ZIP, copy the entire code, and paste it into the editor.
5. Click the **Save** icon (`Ctrl+S`).
6. Click **Deploy → New deployment** (top right).
7. Click the gear icon ⚙️ next to *Select type* and choose **Web app**.
8. Fill in the settings carefully:
   * **Description:** `Cloud Vault Node 1`
   * **Execute as:** `Me (your-gmail@gmail.com)`
   * **Who has access:** `Anyone`
9. Click **Deploy** → **Authorize access** → Choose your Gmail → Click **Advanced → Go to Untitled project (unsafe) → Allow**.
10. Copy the **Web app URL** (ends with `/exec`). Save it in your notes!
11. Repeat Steps 1–10 for **Gmail #2, Gmail #3, ... up to Gmail #15** to stack 150 GB – 225 GB of free storage.

---

## Step 3: Host Your Web App Online for Free (Lifetime HTTPS URL)

### Option A: GitHub Pages (100% Free, Lifetime URL)
1. Create a free account at [github.com](https://github.com/) and create a **New Repository** named `cloud-vault`.
2. Upload all 7 web files (`index.html`, `style.css`, `app.js`, `config.js`, `manifest.json`, `sw.js`) to the repository.
3. Go to **Settings → Pages** in your repository.
4. Under **Build and deployment → Source**, select **Deploy from a branch**, pick `main` and `/ (root)`, and click **Save**.
5. Within 60 seconds, your permanent free website URL will be live at:
   `https://<your-username>.github.io/cloud-vault/`

### Option B: Cloudflare Pages (Fastest Global CDN)
1. Go to [dash.cloudflare.com](https://dash.cloudflare.com/) → **Workers & Pages → Create → Pages → Upload assets**.
2. Drag and drop the `cloud-vault-gallery` folder and click **Deploy site**.
3. You immediately get a free `*.pages.dev` lifetime HTTPS URL.

---

## Step 4: Activate & Connect Your Gmail Nodes

1. Open your live website URL on your phone or PC.
2. If you didn't edit `config.js` beforehand, paste your **Firebase Database URL** into the setup box and click **Connect & Launch Vault**.
3. On the Lock Screen, switch to **Admin** and log in with the default admin password:
   * **Default Admin Password:** `admin1234`
   * **Default Friend Password:** `friends123`
4. Open **⚙️ Admin → 🔐 Passwords & Settings** and immediately change both passwords to your own custom passwords.
5. Open **⚙️ Admin → ☁️ Gmail Nodes**, paste your **Web App URL (`/exec`)** from Step 2, give it a name (e.g., `Gmail #1`), and click **Verify & Add Node**. Add all your Gmail nodes!
6. Go to **📤 Upload Media** and upload your photos!

---

## How Automatic Multi-Drive Failover Works
* Photos are uploaded to **Node #1** in **100% untouched original resolution** inside a folder named `CloudVault_Original_Media`.
* After every upload, the app checks the live remaining storage on that Gmail account.
* As soon as a Gmail account has **less than 200 MB free**, the app automatically marks it `FULL` and seamlessly routes all subsequent uploads to **Node #2**, then **Node #3**, and so on—with zero manual switching.

---

## Mobile App Experience for Friends
1. Send your website URL and **Friend Password** to your friends.
2. On Android (Chrome) or iPhone (Safari), they can tap **Share / Menu → Add to Home Screen** to install **Cloud Vault** as a full-screen mobile app.
3. Friends can swipe through photos in full screen, double-tap to zoom, and tap **⬇️ Original** to download the exact uncompressed original file directly to their device.
