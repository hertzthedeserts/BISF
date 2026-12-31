# NEXUSSEC Cybersecurity Website

A responsive, dark futuristic cybersecurity company website built with plain HTML, CSS, and JavaScript.

## Files
- `index.html` — page content and sections
- `styles.css` — responsive layout, visual styling, animations
- `script.js` — mobile menu, WhatsApp link, inquiry email draft, admin preview
- `assets/cyber-hero.png` — generated hero artwork

## Run locally
1. Extract the ZIP.
2. Open `index.html` in a browser.
3. For a local web server, open a terminal in this folder and run:
   - Python: `python -m http.server 8000`
   - Then visit `http://localhost:8000`

The Google Fonts connection requires internet; the page otherwise uses fallback fonts.

## Customize before publishing
Open `script.js` and replace:
- `WHATSAPP_NUMBER = "254700000000"` with your real WhatsApp number in international digits-only format.
- `CONTACT_EMAIL = "hello@example.com"` with the email address where you want to receive inquiries.

Search `index.html` for `NexusSec`, `info@nexussec.co.ke`, and `+254 700 123 456` (placeholders) to customize your company name, copy, and footer. Replace the sample service descriptions with services you genuinely offer. Do not publish invented client counts, certifications, compliance claims, or testimonials.

## Publish for free (static website)
### Netlify
1. Go to https://app.netlify.com/drop
2. Sign in if prompted.
3. Drag the extracted `nexussec_website` folder onto the page (or use Netlify's manual deploy instructions).
4. Netlify will provide a public URL. Add a custom domain in Site settings if you own one.

### GitHub Pages
1. Create a GitHub repository and upload the files in this folder.
2. Open repository Settings → Pages.
3. Choose deployment from the `main` branch and root folder.
4. Save and wait for GitHub Pages to publish the site.

## Important functionality notes
- WhatsApp opens a chat link once you replace the placeholder number.
- The contact form sends by email via FormSubmit (first submission triggers a one-time activation email to CONTACT_EMAIL). If sending fails it opens an email draft instead.
- “Admin preview” is a visual front-end demo only. It has no real login, database, access control, or persistent inquiry storage. The sample inquiries are held only in page memory.
- For a real admin dashboard, user login, persistent inquiry storage, and automatic form delivery, connect a backend and database (for example Supabase/Firebase or a custom API), add server-side authorization, and configure secure environment variables. Do not put secrets in front-end JavaScript.
- HTTPS is recommended and normally supplied by static hosting providers.

## Suggested next steps
1. Confirm the company name and logo.
2. Add real contact information.
3. Add genuine business registration details and service coverage if appropriate.
4. Connect an actual contact form endpoint.
5. Build the authenticated admin system only after selecting a backend.
