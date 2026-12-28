// messenger.messages.onNewMailReceived.addListener((folder, messageList) => {
//   if(messageList.messages.length){
//     for (var m = 0; m < messageList.messages.length; m++){
//       browser.messages.getFull(messageList.messages[m].id).then((messagePart) => {
//         MailHops.getRoute(messageList.messages[m].id, messagePart.headers);
//       });
//     }
//   }
// });

// Keep track of MailHops instances per tab.
let tabHops = new Map();

browser.messageDisplayAction.onClicked.addListener((tab) => {
  let mailHop = tabHops.get(tab.id);
  if (mailHop?.isLoaded) {
    browser.messageDisplayAction.setPopup({
      tabId: tab.id,
      popup: `content/mailhops_details.xhtml?tabId=${tab.id}`
    });
    browser.messageDisplayAction.openPopup();
  }
});

async function initMessageTab(tab, message) {

  // RDAP analysis runs independently of MailHops.
  void RDAPDisplay.analyze(tab.id, message);

  let mailHop = new MailHops();
  let messagePart = await messenger.messages.getFull(message.id);
  await mailHop.init(tab.id, message.id, messagePart.headers);
  tabHops.set(tab.id, mailHop);
}
messenger.messageDisplay.onMessageDisplayed.addListener(initMessageTab);

// Discard RDAP state when the displayed tab is closed.
browser.tabs.onRemoved.addListener(tabId => {
  RDAPDisplay.forget(tabId);
  tabHops.delete(tabId);
});

// Clear the indicator when no single message is displayed.
if (browser.messageDisplay.onMessagesDisplayed) {

  browser.messageDisplay.onMessagesDisplayed.addListener(
    (tab, messages) => {

      if (Array.isArray(messages) &&
          messages.length !== 1) {

        void RDAPDisplay.clear(tab.id).catch(() => {});
      }
    }
  );
}


function connected(port) {

  if (port.name !== "MailHops")
    return;

  let selected = null;
  let disconnected = false;

  function send(data) {

    if (disconnected)
      return;

    try {
      port.postMessage(data);
    } catch {
      disconnected = true;
    }
  }

  const unsubscribe = RDAPDisplay.subscribe(
    (tabId, messageId, result) => {

      if (!selected || selected.tabId !== tabId)
        return;

      if (selected.messageId !== messageId) {

        send({
          cmd: "rdap",
          messageId: selected.messageId,
          invalidated: true,
          rdap: null
        });

        selected = null;

        return;
      }

      send({
        cmd: "rdap",
        messageId,
        rdap: result
      });
    }
  );

  port.onDisconnect.addListener(() => {

    disconnected = true;

    unsubscribe();
  });

  port.onMessage.addListener(async m => {

    if (m.command !== "details" ||
        !Number.isInteger(m.tabId))
      return;

    try {

      const displayed =
        await browser.messageDisplay
          .getDisplayedMessage(m.tabId);

      const mailHop = tabHops.get(m.tabId);

      if (!displayed ||
          !mailHop?.message ||
          displayed.id !== mailHop.message.id) {

        send({
          cmd: "unavailable"
        });

        return;
      }

      selected = {
        tabId: m.tabId,
        messageId: displayed.id
      };

      send({
        cmd: "details",
        message: mailHop.message,
        response: mailHop.response,
        options: mailHop.options,
        rdap: RDAPDisplay.getResult(
          m.tabId, displayed.id
        )
      });

    } catch {

      send({
        cmd: "unavailable"
      });
    }
  });
}
browser.runtime.onConnect.addListener(connected);


// Update all messages currently displayed.
async function updateAllCurrentMessages() {
  let tabs = await browser.tabs.query({})
  let messageTabs = tabs.filter(tab => ["mail", "messageDisplay"].includes(tab.type));
  for (let messageTab of messageTabs) {
    let message = await browser.messageDisplay.getDisplayedMessage(messageTab.id);
    if (message) {
      await initMessageTab(messageTab, message);
    }
  }
}
updateAllCurrentMessages();
