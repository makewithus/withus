// Fallback for the WITHUS mobile app after an HDFC checkout started in the app.
// Android normally opens this address straight in the app (App Links). If it doesn't,
// this page hands the same address to the WITHUS app only (explicit package).
(function () {
  var btn = document.getElementById('open-app');
  var title = document.getElementById('title');
  var message = document.getElementById('message');
  var isAndroid = /Android/i.test(navigator.userAgent || '');

  if (!isAndroid) {
    title.textContent = 'Open WITHUS on your phone';
    message.textContent =
      'This payment was started in the WITHUS mobile app. Open the app on your phone to see your plan.';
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
