/* The approval console (P14): wait for a job, refresh when something changed.  Everything works without this file. */
(function () {
  "use strict";
  var body = document.body;
  var every = Math.max(2, parseInt(body.getAttribute("data-refresh") || "0", 10) || 0) * 1000;
  var version = body.getAttribute("data-version") || "";
  var job = body.getAttribute("data-job") || "";
  var touched = 0;

  function get(url, done) {
    var req = new XMLHttpRequest();
    req.open("GET", url, true);
    req.setRequestHeader("Accept", "application/json");
    req.onreadystatechange = function () {
      if (req.readyState !== 4) { return; }
      if (req.status === 401) { window.location.href = "/ops/login"; return; }
      if (req.status !== 200) { return; }
      try { done(JSON.parse(req.responseText)); } catch (err) { /* a broken answer: the next round asks again */ }
    };
    req.send(null);
  }

  ["input", "change", "focusin"].forEach(function (name) {
    document.addEventListener(name, function () { touched = Date.now(); }, true);
  });

  if (job) {
    var poll = function () {
      get("/ops/api/job?id=" + encodeURIComponent(job), function (answer) {
        if (answer.state === "done" || answer.state === "failed" || answer.state === "gone") {
          window.location.replace("/ops/?job=" + encodeURIComponent(job));
        } else {
          window.setTimeout(poll, 1500);
        }
      });
    };
    window.setTimeout(poll, 1200);
    return;
  }

  if (!version) { return; }
  window.setInterval(function () {
    if (document.hidden) { return; }
    get("/ops/api/version", function (answer) {
      if (!answer.v || answer.v === version) { return; }
      if (Date.now() - touched < 30000) {
        document.getElementById("update").hidden = false;
      } else {
        window.location.reload();
      }
    });
  }, every);
}());
