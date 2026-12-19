(function () {
  var API = (document.currentScript && document.currentScript.dataset.api) || "https://variantiq-chatbot.vercel.app";
  var css = `#viq-b{position:fixed;left:20px;bottom:20px;width:56px;height:56px;border-radius:50%;background:#1d4ed8;color:#fff;border:0;font-size:24px;cursor:pointer;box-shadow:0 4px 14px #0004;z-index:99999}
  #viq-w{position:fixed;left:20px;bottom:90px;width:340px;max-width:calc(100vw - 40px);height:480px;background:#fff;border-radius:14px;box-shadow:0 8px 30px #0003;display:none;flex-direction:column;font:14px system-ui;z-index:99999;overflow:hidden}
  #viq-w header{background:#1d4ed8;color:#fff;padding:12px 14px;font-weight:600}
  #viq-m{flex:1;overflow:auto;padding:12px;display:flex;flex-direction:column;gap:8px;background:#f6f7fb}
  .viq-x{max-width:85%;padding:8px 11px;border-radius:12px;line-height:1.4;white-space:pre-wrap}
  .viq-bot{background:#fff;align-self:flex-start;border:1px solid #e3e6ee}.viq-me{background:#1d4ed8;color:#fff;align-self:flex-end}
  .viq-q{display:flex;flex-wrap:wrap;gap:6px}.viq-q button{border:1px solid #1d4ed8;color:#1d4ed8;background:#fff;border-radius:16px;padding:5px 10px;cursor:pointer;font-size:12px}
  #viq-f{display:flex;border-top:1px solid #e3e6ee}#viq-f input{flex:1;border:0;padding:12px;outline:0;font-size:14px}#viq-f button{border:0;background:none;color:#1d4ed8;font-weight:600;padding:0 14px;cursor:pointer}
  .viq-lead input{display:block;width:100%;box-sizing:border-box;margin:4px 0;padding:6px;border:1px solid #ccd;border-radius:6px}`;
  var s = document.createElement("style"); s.textContent = css; document.head.appendChild(s);
  var b = document.createElement("button"); b.id = "viq-b"; b.textContent = "💬";
  var w = document.createElement("div"); w.id = "viq-w";
  w.innerHTML = '<header>VariantIQ Assistant</header><div id="viq-m"></div><form id="viq-f"><input placeholder="Ask about stock, uploads, pricing…" autocomplete="off"><button>Send</button></form>';
  document.body.append(b, w);
  var m = w.querySelector("#viq-m"), f = w.querySelector("form"), inp = f.querySelector("input"), hist = [];
  function add(t, who) { var d = document.createElement("div"); d.className = "viq-x viq-" + who; d.textContent = t; m.appendChild(d); m.scrollTop = m.scrollHeight; return d; }
  function chips(list) { var d = document.createElement("div"); d.className = "viq-q"; list.forEach(function (x) { var c = document.createElement("button"); c.textContent = x.label; c.onclick = function () { d.remove(); x.fn ? x.fn() : ask(x.q || x.label); }; d.appendChild(c); }); m.appendChild(d); m.scrollTop = m.scrollHeight; }
  function lead() {
    var d = document.createElement("div"); d.className = "viq-x viq-bot viq-lead";
    d.innerHTML = '<b>Contact the team</b><input name="name" placeholder="Your name"><input name="dealership" placeholder="Dealership"><input name="contact" placeholder="Phone or email"><input name="message" placeholder="What do you need? (demo, pricing, issue)"><button>Submit</button>';
    d.querySelector("button").onclick = function () {
      var v = {}; d.querySelectorAll("input").forEach(function (i) { v[i.name] = i.value; });
      if (!v.name || !v.contact) return alert("Name and contact required");
      fetch(API + "/api/lead", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(v) })
        .then(function () { d.remove(); add("Thanks " + v.name + "! The team will reach out soon.", "bot"); });
    };
    m.appendChild(d); m.scrollTop = m.scrollHeight;
  }
  function ask(t) {
    add(t, "me"); hist.push({ role: "user", content: t });
    var th = add("…", "bot");
    fetch(API + "/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messages: hist }) })
      .then(function (r) { return r.json(); })
      .then(function (j) { th.textContent = j.reply; hist.push({ role: "assistant", content: j.reply }); if (/contact details|name and phone|share your name/i.test(j.reply)) lead(); })
      .catch(function () { th.textContent = "Sorry, something went wrong. Please try again."; });
  }
  function menu() { chips([
    { label: "What is VariantIQ?" }, { label: "How does it work?" }, { label: "Which files to upload?", q: "Which files do I upload?" },
    { label: "Holding cost" , q: "How is holding cost calculated?" }, { label: "Order / Hold / Clear?", q: "What do Order, Hold and Clear mean?" },
    { label: "Pricing / demo", fn: function () { add("Pricing / demo", "me"); add("Happy to help, share your details:", "bot"); lead(); } },
    { label: "Report a problem", fn: function () { add("Report a problem", "me"); add("Sorry about that! Please share details:", "bot"); lead(); } } ]); }
  b.onclick = function () { var o = w.style.display === "flex"; w.style.display = o ? "none" : "flex"; if (!o && !m.children.length) { add("Hi! 👋 I'm the VariantIQ assistant. What can I help with?", "bot"); menu(); } };
  f.onsubmit = function (e) { e.preventDefault(); if (inp.value.trim()) { ask(inp.value.trim()); inp.value = ""; } };
})();
