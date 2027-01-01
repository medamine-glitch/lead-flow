/*! LeadFlow snippet. <script src="https://YOUR-CRM/leadflow.js" data-key="lf_pk_..." data-whatsapp="2126XXXXXXXX" defer></script> */
(function (w, d) {
  var s = d.currentScript || d.querySelector('script[data-key][src*="leadflow"]');
  if (!s) return;
  var API = (s.getAttribute('data-api') || new URL(s.src).origin) + '/api/public';
  var KEY = s.getAttribute('data-key') || '';
  var NUM = (s.getAttribute('data-whatsapp') || '').replace(/\D/g, '');
  var MSG = s.getAttribute('data-message') || 'Hello! I would like more information.';
  var SK = 'lf_attr', DAY = 864e5;
  var P = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'fbclid', 'ad_name', 'ad_id', 'campaign'];

  function store(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function load(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
  function cookie(n) { var m = d.cookie.match(new RegExp('(?:^|; )' + n + '=([^;]*)')); return m ? decodeURIComponent(m[1]) : ''; }

  // Capture attribution (30 days). A visit with new ad params overwrites the previous one (last paid touch).
  var q = new URLSearchParams(w.location.search), a = load(SK), fresh = {}, has = false;
  P.forEach(function (k) { var v = q.get(k); if (v) { fresh[k] = v.slice(0, 500); has = true; } });
  if (!a || a.exp < Date.now() || has) {
    var ref = d.referrer && d.referrer.indexOf(w.location.host) < 0 ? d.referrer : '';
    a = { d: has ? fresh : (a && a.exp > Date.now() ? a.d : {}), landing_page: w.location.href.slice(0, 1000), referrer: ref.slice(0, 1000), exp: Date.now() + 30 * DAY };
    store(SK, a);
  }

  function attribution() {
    var x = load(SK) || a, o = {};
    for (var k in x.d) o[k] = x.d[k];
    o.landing_page = x.landing_page || ''; o.referrer = x.referrer || '';
    o.fbp = cookie('_fbp');
    o.fbc = cookie('_fbc') || (o.fbclid ? 'fb.1.' + Date.now() + '.' + o.fbclid : '');
    if (!o.ad_name && o.utm_content) o.ad_name = o.utm_content;
    delete o.ad_id;
    return o;
  }

  function post(path, body, ms) {
    var c = w.AbortController ? new AbortController() : null;
    var t = c && setTimeout(function () { c.abort(); }, ms || 4000);
    return fetch(API + path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': KEY }, body: JSON.stringify(body), signal: c && c.signal, keepalive: true })
      .then(function (r) { if (t) clearTimeout(t); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
  }

  function fallbackUrl(num) { return 'https://wa.me/' + (num || NUM) + '?text=' + encodeURIComponent(MSG); }

  /** Click on a WhatsApp button: get a short code, then open WhatsApp. Never blocks the visitor. */
  function openWhatsApp(el) {
    var num = ((el && el.getAttribute('data-leadflow-whatsapp')) || NUM).replace(/\D/g, '');
    var mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    var win = mobile ? null : w.open('', '_blank');
    var done = false;
    function go(url) { if (done) return; done = true; if (win) win.location.href = url; else w.location.href = url; }
    setTimeout(function () { go(fallbackUrl(num)); }, 2500);
    post('/wa-click', attribution(), 2400).then(function (r) { go(r.whatsappUrl || fallbackUrl(num)); }, function () { go(fallbackUrl(num)); });
  }

  /** Submit a form element. Field names: full_name|name, phone|tel, email, city, service|service_interest, message, website (honeypot). */
  function submitForm(form) {
    var f = new FormData(form), g = function () { for (var i = 0; i < arguments.length; i++) { var v = f.get(arguments[i]); if (v) return String(v); } return ''; };
    var body = attribution();
    body.full_name = g('full_name', 'name'); body.phone = g('phone', 'tel'); body.email = g('email');
    body.city = g('city'); body.service_interest = g('service_interest', 'service'); body.message = g('message'); body.website = g('website');
    return post('/leads', body, 8000);
  }

  /** For sites with their own WhatsApp buttons: a click code for the message, or null if LeadFlow is slow or down.
   *  Never rejects, never waits more than `ms` (default 1200). */
  function whatsappCode(ms) {
    return post('/wa-click', attribution(), ms || 1200).then(function (r) { return (r && r.code) || null; }, function () { return null; });
  }

  /** For sites with their own forms: send the lead with its campaign, fbc and fbp. Never rejects (true = saved). */
  function sendLead(fields) {
    var body = attribution();
    for (var k in fields) if (fields[k] != null && fields[k] !== '') body[k] = String(fields[k]).slice(0, 1000);
    return post('/leads', body, 8000).then(function () { return true; }, function () { return false; });
  }

  d.addEventListener('click', function (e) {
    var el = e.target && e.target.closest && e.target.closest('[data-leadflow-whatsapp]');
    if (!el) return;
    e.preventDefault();
    openWhatsApp(el);
  });
  d.addEventListener('submit', function (e) {
    var form = e.target;
    if (!form || !form.hasAttribute || !form.hasAttribute('data-leadflow-form')) return;
    e.preventDefault();
    var ok = form.getAttribute('data-success') || 'Thank you! We will call you very soon.';
    submitForm(form).then(function () { form.reset(); form.dispatchEvent(new CustomEvent('leadflow:success')); if (!form.hasAttribute('data-silent')) alert(ok); },
      function (err) { form.dispatchEvent(new CustomEvent('leadflow:error', { detail: err })); if (!form.hasAttribute('data-silent')) alert('Sorry, please try again or contact us on WhatsApp.'); });
  });

  w.LeadFlow = { submitForm: submitForm, openWhatsApp: openWhatsApp, attribution: attribution, whatsappCode: whatsappCode, sendLead: sendLead };
})(window, document);
