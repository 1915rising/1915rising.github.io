// 1915 Arcade — shared visual layer (v2, visual quality pass)
// Decorative only: wraps each canvas in a frame with a glare/vignette
// overlay (pointer-events: none, so controls are untouched) and adds a
// back-to-arcade pill on pages that don't already have one.
(function () {
  function frame(canvas) {
    if (!canvas || canvas.parentElement.classList.contains("arcade-frame")) return;
    var wrap = document.createElement("div");
    wrap.className = "arcade-frame";
    canvas.parentElement.insertBefore(wrap, canvas);
    wrap.appendChild(canvas);
    var glare = document.createElement("div");
    glare.className = "arcade-glare";
    wrap.appendChild(glare);
  }

  function ensureBackLink() {
    var has = document.querySelector('.topbar a, a.back, .back a, a[href="../"], a[href="../index.html"]');
    if (has) return;
    var bar = document.createElement("div");
    bar.className = "topbar";
    bar.style.cssText = "width:100%;max-width:520px;margin-bottom:4px;";
    var a = document.createElement("a");
    a.href = "../";
    a.textContent = "\u2190 Back to 1915 Arcade";
    bar.appendChild(a);
    document.body.insertBefore(bar, document.body.firstChild);
  }

  function init() {
    document.querySelectorAll("canvas").forEach(frame);
    ensureBackLink();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
