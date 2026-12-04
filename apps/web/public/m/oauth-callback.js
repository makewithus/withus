// Fallback for the WITHUS mobile app's OAuth return (e.g. Gmail integration).
// Android normally opens this address straight in the app (App Links). If it doesn't,
// this page hands the same address to the WITHUS app only (explicit package).
// OAuth stays strictly on https:// (never custom URL schemes like withus://) until iOS Universal Links are enabled.
(function () {
  var btn = document.getElementById('open-app');
  var title = document.getElementById('title');
  var message = document.getElementById('message');
  var isAndroid = /Android/i.test(navigator.userAgent || '');

  if (!isAndroid) {
    title.textContent = 'Open WITHUS on your phone';
    message.textContent =
      'Gmail OAuth requires verified App Links (Android) or Universal Links (coming for iOS). Please connect Gmail from the Android app or WITHUS Web — it syncs across your workspace.';
    return;
  }

  var target =
    'intent://' + location.host + location.pathname + location.search +
    '#Intent;scheme=https;package=com.withus.securebrowser;end';
  btn.setAttribute('href', target);
  btn.className = 'btn';
  try {
    window.location.replace(target);
  } catch (e) {
    // Button stays available
  }
})();
