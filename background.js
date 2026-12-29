// Only this script can reach the helper, so the page's script asks through it.
chrome.runtime.onMessage.addListener((request, sender, reply) => {
  chrome.runtime.sendNativeMessage("com.enhanced_github.open_pr", request).then(reply, (error) => {
    reply({ error: error.message, code: /not found/.test(error.message) ? "no-helper" : null });
  });
  return true;
});
