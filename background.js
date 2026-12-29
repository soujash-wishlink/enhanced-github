// Only this script can reach the helper, so the page's script asks through it.
chrome.runtime.onMessage.addListener((request, sender, reply) => {
  chrome.runtime.sendNativeMessage("com.enhanced_github.open_pr", request).then(reply, (error) => {
    const isMissing = /not found/.test(error.message);
    const fix = "Run python3 helper/install.py in the extension folder, then try again";
    reply({ error: `The helper did not answer (${error.message}) ${fix}`, code: isMissing ? "no-helper" : null });
  });
  return true;
});
