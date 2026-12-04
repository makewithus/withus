// Fallback for the WITHUS mobile app's OAuth return (e.g. Gmail integration).
// Android normally opens this address straight in the app (App Links). If it doesn't,
// this page hands the same address to the WITHUS app only (explicit package).
// iPhone has no verified app links yet, so it gets a button to the app's withus:// address
// (button only, no automatic jump: Safari shows an error if the app is not installed).
(function () {
  var btn = document.getElementById('open-app');
  var title = document.getElementById('title');
  var message = document.getElementById('message');
  var ua = navigator.userAgent || '';
  var isAndroid = /Android/i.test(ua);
  // iPadOS reports itself as a Mac; touch support tells them apart.
  var isIOS = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1);

  if (isIOS) {
    btn.setAttribute('href', 'withus://' + location.pathname.replace(/^\//, '') + location.search);
    btn.className = 'btn';
    return;
  }

  if (!isAndroid) {
    title.textContent = 'Open WITHUS on your phone';
    message.textContent =
      'This connection was started in the WITHUS mobile app. Start the connection again from the app on your phone.';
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
