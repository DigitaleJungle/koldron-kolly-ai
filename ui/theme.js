// A plain script in the <head>: sets the app's theme (?theme= in the address) before the first paint, so a dark app
// never shows this page light for a moment. useTheme() in koldron.js still asks, for an app that doesn't send it.
// Also the app's Settings → Animations (?motion=), or the system's reduce-motion from an app that doesn't send it.
const params = new URLSearchParams(location.search);
const theme = params.get("theme");
const motion = params.get("motion");
document.documentElement.dataset.motion =
  motion === "reduce" || motion === "full" ? motion : matchMedia("(prefers-reduced-motion: reduce)").matches ? "reduce" : "full";
if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
