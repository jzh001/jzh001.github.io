(() => {
  const storageKey = "site-theme";
  const root = document.documentElement;
  const system = window.matchMedia("(prefers-color-scheme: dark)");

  try {
    const saved = localStorage.getItem(storageKey);
    if (saved === "light" || saved === "dark") root.dataset.theme = saved;
  } catch {
    // The system color scheme still applies when storage is unavailable.
  }

  document.addEventListener("DOMContentLoaded", () => {
    const toggle = document.getElementById("theme-toggle");
    if (!toggle) return;

    const current = () => root.dataset.theme ?? (system.matches ? "dark" : "light");
    const update = () => toggle.setAttribute("aria-pressed", String(current() === "dark"));

    toggle.addEventListener("click", () => {
      const next = current() === "dark" ? "light" : "dark";
      root.dataset.theme = next;
      update();
      try {
        localStorage.setItem(storageKey, next);
      } catch {
        // Keep the current page theme if the browser blocks persistence.
      }
    });

    system.addEventListener("change", update);
    window.addEventListener("storage", (event) => {
      if (event.key !== storageKey && event.key !== null) return;
      const saved = event.newValue;
      if (saved === "light" || saved === "dark") root.dataset.theme = saved;
      else delete root.dataset.theme;
      update();
    });

    update();
    toggle.hidden = false;
  });
})();
