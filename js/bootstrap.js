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
const tabGenerations = new Map();
const generationListeners = new Map();
let selectionRevision = 0;
let startupRevisions = new Map();

const legacyWrites = new Map();

function enqueueLegacyAction(tabId, isCurrent, action) {
  const previous = legacyWrites.get(tabId) || Promise.resolve();

  const pending = previous.then(async () => {
    if (!isCurrent()) return;
    await action();
  }).catch(() => {
    // UI failures must not interrupt message analysis.
  });

  legacyWrites.set(tabId, pending);

  void pending.then(() => {
    if (legacyWrites.get(tabId) === pending) {
      legacyWrites.delete(tabId);
    }
  });

  return pending;
}

function resetLegacyAction(tabId, isCurrent, loading) {
  const action = browser.messageDisplayAction;
  const icon = loading
    ? "/images/refresh.png"
    : "/images/mailhops16.png";
  const title = loading
    ? "Loading..."
    : "No message selected";

  void enqueueLegacyAction(tabId, isCurrent, () =>
    action.setPopup({tabId, popup: ""})
  );
  void enqueueLegacyAction(tabId, isCurrent, () =>
    action.setIcon({tabId, path: icon})
  );
  void enqueueLegacyAction(tabId, isCurrent, () =>
    action.setTitle({tabId, title})
  );
}

function showLegacyUnavailable(tabId, isCurrent) {
  const action = browser.messageDisplayAction;

  void enqueueLegacyAction(tabId, isCurrent, () =>
    action.setPopup({tabId, popup: ""})
  );
  void enqueueLegacyAction(tabId, isCurrent, () =>
    action.setIcon({tabId, path: "/images/mailhops16.png"})
  );
  void enqueueLegacyAction(tabId, isCurrent, () =>
    action.setTitle({tabId, title: "MailHops unavailable"})
  );
}

// Subscribe to invalidation of one specific generation.
function subscribeGeneration(tabId, generation, listener) {

  if (typeof listener !== "function") {
    throw new TypeError("Invalid generation listener");
  }

  if (!generation ||
      !isCurrentGeneration(tabId, generation)) {
    return null;
  }

  let listeners = generationListeners.get(tabId);

  if (!listeners) {
    listeners = new Set();
    generationListeners.set(tabId, listeners);
  }

  // Each subscription owns an independent entry.
  const entry = {generation, listener};

  listeners.add(entry);

  return () => {

    listeners.delete(entry);

    if (listeners.size === 0 &&
        generationListeners.get(tabId) === listeners) {
      generationListeners.delete(tabId);
    }
  };
}

// Invalidation is synchronous and subscriptions are one-shot.
function notifyGenerationInvalidated(tabId) {

  const listeners = generationListeners.get(tabId);

  if (!listeners) return;

  // Detach before invoking callbacks.
  generationListeners.delete(tabId);

  for (const entry of [...listeners]) {

    if (!listeners.has(entry))
      continue;

    listeners.delete(entry);

    try {
      entry.listener(entry.generation);
    } catch {
      // One failing consumer must not affect other consumers.
    }
  }
}

function beginGeneration(tabId) {
  selectionRevision++;
  startupRevisions?.set(tabId, selectionRevision);
  const generation = Object.freeze({
    id: selectionRevision
  });
  tabGenerations.set(tabId, generation);
  tabHops.delete(tabId);
  notifyGenerationInvalidated(tabId);
  return generation;
}

function isCurrentGeneration(tabId, generation) {
  return tabGenerations.get(tabId) === generation;
}

function invalidateGeneration(tabId) {
  selectionRevision++;
  startupRevisions?.set(tabId, selectionRevision);
  tabGenerations.delete(tabId);
  tabHops.delete(tabId);
  notifyGenerationInvalidated(tabId);
}

browser.messageDisplayAction.onClicked.addListener((tab) => {
  const tabId = tab.id;
  const mailHop = tabHops.get(tabId);
  const generation = tabGenerations.get(tabId);

  if (!generation || !mailHop?.isLoaded) return;

  const isCurrent = () =>
    isCurrentGeneration(tabId, generation) &&
    tabHops.get(tabId) === mailHop;

  void enqueueLegacyAction(tabId, isCurrent, async () => {
    await browser.messageDisplayAction.setPopup({
      tabId,
      popup: `content/mailhops_details.xhtml?tabId=${tabId}`
    });

    if (!isCurrent()) return;

    await browser.messageDisplayAction.openPopup();
  });
});

async function initMessageTab(
  tab, message, bypassCache = false
) {

  const generation = beginGeneration(tab.id);
  const isCurrent = () =>
    isCurrentGeneration(tab.id, generation);

  resetLegacyAction(tab.id, isCurrent, true);

  const full = Promise.resolve().then(() =>
    messenger.messages.getFull(message.id)
  );

  // One headers promise and one authentication analysis
  // owned by the current message generation.
  const headersPromise = full.then(part => part.headers);

  const authPromise = headersPromise.then(headers => {
    if (!isCurrent()) {
      throw new Error("Obsolete authentication generation");
    }

    return MailAuthThunderbird.analyze(message, headers);
  });

  // Attach rejection handlers immediately, independently
  // of the lifetime of either consumer.
  void headersPromise.catch(() => {});
  void authPromise.catch(() => {});

  void RDAPDisplay.analyze(
    tab.id, message, headersPromise, authPromise
  ).catch(() => {});

  try {
    const messagePart = await full;

    if (!isCurrent()) return;

    const mailHop = new MailHops();

    const initialized = await mailHop.init(
      tab.id, message.id, messagePart.headers, isCurrent,
      action => enqueueLegacyAction(tab.id, isCurrent, action),
      true, // Loading state already queued by the Bootstrap.
      authPromise,
      bypassCache === true
    );

    if (!isCurrent()) return;

    if (initialized === false) {
      tabHops.delete(tab.id);
      showLegacyUnavailable(tab.id, isCurrent);
      return;
    }

    tabHops.set(tab.id, mailHop);

  } catch {
    // Legacy initialization failure must not stop RDAP.
    if (!isCurrent()) return;

    tabHops.delete(tab.id);
    showLegacyUnavailable(tab.id, isCurrent);
  }
}
messenger.messageDisplay.onMessageDisplayed.addListener(
  (tab, message) => initMessageTab(tab, message)
);

// Discard RDAP state when the displayed tab is closed.
browser.tabs.onRemoved.addListener(tabId => {
  invalidateGeneration(tabId);
  RDAPDisplay.forget(tabId);
});

// Clear the indicator when no single message is displayed.
if (browser.messageDisplay.onMessagesDisplayed) {

  browser.messageDisplay.onMessagesDisplayed.addListener(
    (tab, messages) => {

      if (Array.isArray(messages) &&
          messages.length !== 1) {

        const generation = beginGeneration(tab.id);
        const isCurrent = () =>
          isCurrentGeneration(tab.id, generation);

        resetLegacyAction(tab.id, isCurrent, false);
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
  let requestRevision = 0;

  // Release all subscriptions owned by one selection.
  function releaseSelection() {

    const previous = selected;

    selected = null;

    if (!previous) return;

    for (const unsubscribe of previous.subscriptions) {

      try {
        unsubscribe();
      } catch {
        // Continue releasing the remaining subscriptions.
      }
    }

    previous.subscriptions.length = 0;
  }

  // One cleanup path for disconnect and transmission failure.
  function disconnect() {

    if (disconnected) return;

    disconnected = true;
    requestRevision++;

    releaseSelection();
  }

  function send(data) {

    if (disconnected)
      return false;

    try {

      port.postMessage(data);

      return true;

    } catch {

      disconnect();

      return false;
    }
  }

  function isSelected(selection) {

    return !disconnected &&
      selected === selection &&
      isCurrentGeneration(
        selection.tabId,
        selection.generation
      ) &&
      tabHops.get(selection.tabId) === selection.mailHop;
  }

  // Invalidate both views without retaining the old model.
  function invalidateSelection(selection) {

    if (selected !== selection)
      return;

    const messageId = selection.messageId;
    const generation = selection.generation.id;

    releaseSelection();

    send({
      cmd: "rdap",
      messageId,
      generation,
      invalidated: true,
      rdap: null
    });

    send({
      cmd: "auth",
      messageId,
      generation,
      invalidated: true,
      auth: null
    });
  }

  port.onDisconnect.addListener(disconnect);

  const pendingRemovals = new Set();

  async function removeSelectedCache(m) {

    const selection = selected;

    if (!selection ||
        !isSelected(selection) ||
        pendingRemovals.has(selection) ||
        m.messageId !== selection.messageId ||
        m.generation !== selection.generation.id) {

      return;
    }

    const hash = selection.mailHop.message.hash;

    const current = () =>
      isSelected(selection) &&
      selection.mailHop.message.hash === hash;

    pendingRemovals.add(selection);

    function acknowledge(success) {

      return send({

        cmd: "cache-removed",
        messageId: selection.messageId,
        generation: selection.generation.id,
        success
      });
    }

    try {

      const displayed =
        await browser.messageDisplay
          .getDisplayedMessage(selection.tabId);

      if (!current())
        return;

      if (!displayed ||
          displayed.id !== selection.messageId) {

        invalidateSelection(selection);
        return;
      }

      if (!MailHopsLegacyCache.validHash(hash)) {

        acknowledge(false);
        return;
      }

      const removed = await MailHopsLegacyCache
        .shared()
        .remove(hash,current);

      if (!current())
        return;

      if (!removed) {

        acknowledge(false);
        return;
      }

      // Recheck the actual displayed message after
      // the asynchronous storage transaction.

      const confirmed =
        await browser.messageDisplay
          .getDisplayedMessage(selection.tabId);

      if (!current())
        return;

      if (!confirmed ||
          confirmed.id !== selection.messageId) {

        invalidateSelection(selection);
        return;
      }

      // No await between the final generation check
      // and the start of the new generation.

      if (!acknowledge(true) || !current())
        return;

      void initMessageTab(
        {id: selection.tabId},
        confirmed,
        true
      ).catch(() => {});

    } catch {

      if (current())
        acknowledge(false);

    } finally {

      pendingRemovals.delete(selection);
    }
  }

  port.onMessage.addListener(async m => {

    if (!disconnected &&
        m?.command === "remove-cache") {

      await removeSelectedCache(m);

      return;
    }

    if (disconnected ||
        !m ||
        m.command !== "details" ||
        !Number.isInteger(m.tabId))
      return;

    const revision = ++requestRevision;

    releaseSelection();

    const tabId = m.tabId;
    const generation = tabGenerations.get(tabId);
    const mailHop = tabHops.get(tabId);

    const requestCurrent = () =>
      !disconnected &&
      requestRevision === revision;

    const generationCurrent = () =>
      !!generation &&
      isCurrentGeneration(tabId, generation) &&
      tabHops.get(tabId) === mailHop;

    try {

      if (!generationCurrent() ||
          !mailHop?.message) {

        send({cmd: "unavailable"});

        return;
      }

      const displayed =
        await browser.messageDisplay
          .getDisplayedMessage(tabId);

      if (!requestCurrent())
        return;

      if (!generationCurrent() ||
          !displayed ||
          displayed.id !== mailHop.message.id) {

        send({cmd: "unavailable"});

        return;
      }

      const selection = {
        tabId,
        messageId: displayed.id,
        generation,
        mailHop,
        subscriptions: []
      };

      selected = selection;

      const unsubscribeGeneration =
        subscribeGeneration(
          tabId,
          generation,
          () => invalidateSelection(selection)
        );

      if (!unsubscribeGeneration) {

        releaseSelection();

        send({cmd: "unavailable"});

        return;
      }

      selection.subscriptions.push(
        unsubscribeGeneration
      );

      const unsubscribeRDAP =
        RDAPDisplay.subscribe(
          (updatedTabId, messageId, result) => {

            if (updatedTabId !== tabId ||
                !isSelected(selection))
              return;

            if (messageId !== selection.messageId) {

              invalidateSelection(selection);

              return;
            }

            send({
              cmd: "rdap",
              messageId,
              generation: generation.id,
              rdap: result
            });
          }
        );

      selection.subscriptions.push(
        unsubscribeRDAP
      );

      const unsubscribeAuth =
        mailHop.subscribeAuth(snapshot => {

          if (!isSelected(selection))
            return;

          send({
            cmd: "auth",
            messageId: selection.messageId,
            generation: generation.id,
            auth: snapshot
          });
        });

      selection.subscriptions.push(
        unsubscribeAuth
      );

      if (!isSelected(selection)) {

        invalidateSelection(selection);

        return;
      }

      // Initial snapshot: no new analysis and no AUTH await.
      send({
        cmd: "details",
        messageId: selection.messageId,
        generation: generation.id,
        message: mailHop.message,
        response: mailHop.response,
        options: mailHop.options,
        rdap: RDAPDisplay.getResult(
          tabId, selection.messageId
        ),
        auth: mailHop.getAuthSnapshot()
      });

    } catch {

      if (!requestCurrent())
        return;

      releaseSelection();

      send({cmd: "unavailable"});
    }
  });
}
browser.runtime.onConnect.addListener(connected);


// Update all messages currently displayed.
async function updateAllCurrentMessages() {
  const revision = selectionRevision;
  try {
    const tabs = await browser.tabs.query({});
    const messageTabs = tabs.filter(tab =>
      ["mail", "messageDisplay"].includes(tab.type)
    );

    await Promise.allSettled(messageTabs.map(async tab => {
      const changed = () =>
        (startupRevisions?.get(tab.id) || 0) > revision;

      if (changed()) return;

      const message =
        await browser.messageDisplay.getDisplayedMessage(tab.id);

      if (changed()) return;

      if (message) await initMessageTab(tab, message);
    }));
  } finally {
    startupRevisions = null;
  }
}
void updateAllCurrentMessages().catch(() => {});
