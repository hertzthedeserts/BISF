// ===== SET THESE TWO BEFORE LAUNCH =====
const WHATSAPP_NUMBER = "254700000000";   // digits only, e.g. 2547XXXXXXXX
const CONTACT_EMAIL = "hello@example.com"; // inbox that receives inquiries
// =======================================
const $ = (id) => document.getElementById(id);
const demoWa = WHATSAPP_NUMBER === "254700000000";
const demoMail = CONTACT_EMAIL === "hello@example.com";

// Mobile menu
const menuToggle = $("menuToggle"), mainNav = $("mainNav");
function setMenu(open){
  mainNav.classList.toggle("open", open);
  menuToggle.setAttribute("aria-expanded", String(open));
  menuToggle.setAttribute("aria-label", open ? "Close navigation" : "Open navigation");
}
menuToggle.addEventListener("click", () => setMenu(!mainNav.classList.contains("open")));
mainNav.querySelectorAll("a").forEach(a => a.addEventListener("click", () => setMenu(false)));
document.addEventListener("keydown", e => { if (e.key === "Escape") setMenu(false); });
$("year").textContent = new Date().getFullYear();

// WhatsApp buttons (hero + contact)
const waHref = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent("Hello NexusSec, I'd like to discuss cybersecurity services.")}`;
document.querySelectorAll(".wa-link").forEach(a => {
  if (!demoWa) a.href = waHref;
  else a.removeAttribute("target"); // demo number: fall back to the contact form
});

// Inquiries (saved in this browser, shown in admin preview)
const KEY = "nexussec_inquiries";
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } };
const save = (list) => { try { localStorage.setItem(KEY, JSON.stringify(list)); } catch {} };
let inquiries = load();
function renderInquiries(){
  $("inquiryCount").textContent = String(inquiries.length).padStart(2, "0");
  const box = $("inquiryList");
  box.innerHTML = "";
  if (!inquiries.length){
    box.innerHTML = '<div class="empty-state"><p>No inquiries yet. Send one from the contact form to see it here.</p></div>';
    return;
  }
  inquiries.slice().reverse().forEach(item => {
    const row = document.createElement("div"); row.className = "inquiry-item";
    const left = document.createElement("div");
    const name = document.createElement("strong"); name.textContent = item.name;
    const detail = document.createElement("small"); detail.textContent = `${item.service} · ${item.email}`;
    left.append(name, document.createElement("br"), detail);
    const right = document.createElement("span"); right.textContent = item.status;
    row.append(left, right); box.append(row);
  });
}
renderInquiries();
$("clearInquiries").addEventListener("click", () => { inquiries = []; save(inquiries); renderInquiries(); });

// Contact form: sends by email through FormSubmit; falls back to an email draft if sending fails
const form = $("contactForm"), feedback = $("formFeedback");
function say(msg, err){ feedback.textContent = msg; feedback.classList.toggle("err", !!err); }
function openDraft(item){
  const subject = encodeURIComponent(`NexusSec website inquiry: ${item.service}`);
  const body = encodeURIComponent(`Name: ${item.name}\nEmail: ${item.email}\nService: ${item.service}\n\nMessage:\n${item.message || "(none)"}`);
  window.location.href = `mailto:${CONTACT_EMAIL}?subject=${subject}&body=${body}`;
}
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = new FormData(form);
  if (data.get("website")) return; // spam trap
  const item = {
    name: String(data.get("fullName")).trim(), email: String(data.get("email")).trim(),
    service: String(data.get("service")).trim(), message: String(data.get("message")).trim(), status: "SENT"
  };
  const btn = form.querySelector("button[type=submit]");
  btn.disabled = true; say("Sending…");
  try {
    if (demoMail) throw new Error("demo");
    const res = await fetch(`https://formsubmit.co/ajax/${encodeURIComponent(CONTACT_EMAIL)}`, {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ name: item.name, email: item.email, service: item.service, message: item.message, _subject: `NexusSec inquiry: ${item.service}`, _replyto: item.email })
    });
    if (!res.ok) throw new Error("http");
    say("Thank you. Your inquiry was sent and we'll reply by email soon.");
    form.reset();
  } catch {
    item.status = "DRAFT";
    say("We couldn't send automatically, so your email app is opening with the message ready to send.", true);
    openDraft(item);
  } finally { btn.disabled = false; }
  inquiries.push(item); save(inquiries); renderInquiries();
});

// Admin preview (no login: a local viewer, not a secured dashboard)
const overlay = $("adminOverlay"), openAdmin = $("adminOpen"), closeAdmin = $("adminClose");
function showAdmin(){ overlay.classList.add("open"); overlay.setAttribute("aria-hidden","false"); document.body.style.overflow="hidden"; closeAdmin.focus(); }
function hideAdmin(){ overlay.classList.remove("open"); overlay.setAttribute("aria-hidden","true"); document.body.style.overflow=""; openAdmin.focus(); }
openAdmin.addEventListener("click", showAdmin);
closeAdmin.addEventListener("click", hideAdmin);
overlay.addEventListener("click", e => { if (e.target === overlay) hideAdmin(); });
document.addEventListener("keydown", e => { if (e.key === "Escape" && overlay.classList.contains("open")) hideAdmin(); });
