(() => {
  const currentPage = document.currentScript.dataset.sitePage;
  const lastPageKey = "yunyun:last-page";
  let lastPage;
  try {
    lastPage = localStorage.getItem(lastPageKey);
  } catch {
    // Explicit page links still work when browser storage is unavailable.
  }

  if (currentPage === "food") {
    if (location.hash === "#water" || (!location.hash && lastPage === "water")) {
      location.replace("water/#water");
      return;
    }
    window.addEventListener("hashchange", () => {
      if (location.hash === "#water") location.replace("water/#water");
    });
  }

  function rememberPage() {
    try {
      localStorage.setItem(lastPageKey, currentPage);
    } catch {
      // Keep the current page usable while storage is unavailable.
    }
  }

  rememberPage();
  window.addEventListener("pageshow", rememberPage);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) rememberPage();
  });
})();
