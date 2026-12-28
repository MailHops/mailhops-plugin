const queryString = window.location.search;
const urlParams = new URLSearchParams(queryString);
const tabId = parseInt(urlParams.get("tabId"), 10);

var port = browser.runtime.connect({ name: "MailHops" });
port.postMessage({ command: "details", tabId });

let rdapMessageId = null;

port.onMessage.addListener(function (msg) {

  if (msg.cmd === "rdap") {

    if (msg.messageId === rdapMessageId)
      renderRDAP(msg.rdap, msg.invalidated);

    return;
  }

  if (msg.cmd === "unavailable") {

    renderRDAP(null, true);

    return;
  }

  if (msg.cmd !== "details")
    return;

  rdapMessageId = msg.message.id;

  renderRDAP(msg.rdap);

  updateContent(msg);
  document.getElementById("mh-map-button").addEventListener("click", function () {
    // rebuild map url if it's not there
    if (!msg.message.map_url && msg.response && msg.response.route && msg.response.route.length) {
      let header_route = msg.response.route.map(r => r.ip).join(',');
      let lookupURL = '?'+MailHopsUtils.getAPIUrlParams(msg.options)+'&r='+String(header_route)+'&l='+msg.options.lang+'&u='+msg.options.unit;

      if(msg.options.owm_key != '')
        lookupURL += '&owm_key='+msg.options.owm_key;
      if(msg.message.time != null)
        lookupURL += '&t=' + msg.message.time;
      if(msg.message.date != null)
        lookupURL += '&d='+msg.message.date;
      
      msg.message.map_url = MailHopsUtils.getAPIUrl() + '/map/' + lookupURL;
    }
    if(msg.message.map_url)
      browser.tabs.create({ url: msg.message.map_url });  
  });
});

document.getElementById("mh-options-button").addEventListener("click", function () {
  browser.tabs.create({ url: '/content/preferences.html' });  
});

function updateContent(msg, noauth) {  
  //setup reload
  document.getElementById("mh-reload-button").addEventListener("click", async function () { 
    let data = await browser.storage.local.get('messages');
    if (data.messages && data.messages.list[msg.message.hash]) {
      delete data.messages.list[msg.message.hash];
      await browser.storage.local.set({messages: data.messages});      
    }
    this.innerHTML = "Removed!";
    document.location.reload();
  });
  
  if (msg.message.error) {
    document.getElementById('hop-message').classList.add('warning');
    document.getElementById('mh-map-button').style.display = 'none';    
    document.getElementById('hop-message-header').innerHTML = msg.message.error;
  }
  else {
    document.getElementById('hop-message').classList.remove('warning');
    document.getElementById('mh-map-button').style.display = 'inline-block';
  }
  
  const route = msg.response.route || [];
  const sender = msg.message.sender || null;
  const unit = msg.options.unit || "mi";
  const theme = msg.options.theme || "light";
  const debug = msg.options.debug || false;
  let client = null;
  let items = [];
  
  // update theme
  if (theme == "dark") {
    if (!document.getElementById("hop-message").classList.contains("inverted")) {
      document.getElementById('mh-body').classList.add('inverted');
      document.getElementById('hop-message').classList.add('brown');
      document.getElementById('hop-list').classList.add('inverted');
      document.getElementById('mh-pop-segment').classList.add('inverted');
      document.getElementById('mh-map-button').classList.add('inverted');
      document.getElementById('mh-reload-button').classList.add('inverted');
      document.getElementById('mh-options-button').classList.add('inverted');
    }
  } else {
    if (document.getElementById("hop-message").classList.contains("inverted")) {
      document.getElementById('mh-body').classList.remove('inverted');
      document.getElementById('hop-message').classList.remove('brown');
      document.getElementById('hop-list').classList.remove('inverted');
      document.getElementById('mh-pop-segment').classList.remove('inverted');
      document.getElementById('mh-map-button').classList.remove('inverted');
      document.getElementById('mh-reload-button').classList.remove('inverted');
      document.getElementById('mh-options-button').classList.remove('inverted');
    }
  }
  
  for (var i = 0; i < route.length; i++) { 
    var header = 'Private';
    var icon = '/images/local.png';
    // set the client route
    if (route[i].client)
      client = route[i];
    
    if(route[i].countryCode)
      icon = '/images/flags/' + route[i].countryCode.toLowerCase() + '.png';
    
    if(route[i].city && route[i].state)      
      header = route[i].city + ', ' + route[i].state;                
    else if(route[i].city && route[i].countryCode)      
      header = route[i].city + ', ' + route[i].countryCode;        
    else if (route[i].city)              
      header = route[i].city;               
    else if (route[i].state)              
      header = route[i].state;               
    else if (route[i].countryName)           
      header = route[i].countryName;                
    
    var description = '<a href="https://www.mailhops.com/whois/' + route[i].ip + '" target="_blank" title="Who Is?">' + route[i].ip + '</a><br/>';
    
    if (msg.message.secure.indexOf(route[i].ip) !== -1) {
      description += '<img src="/images/auth/lock.png" title="Used TLS or SSL" /> ';
    }
    
    if (route[i].host)          
      description += route[i].host;
    if (route[i].whois && route[i].whois.descr)          
      description += MailHopsUtils.htmlEncode(route[i].whois.descr);
    if (route[i].whois && route[i].whois.netname)          
      description += MailHopsUtils.htmlEncode(route[i].whois.netname);
    
    var weather = '';
    if (route[i].weather) {
      weather = ' <img src="' + route[i].weather.icon_url + '" width="25" /> ';
      weather += Math.round(route[i].weather.temp).toString() + '°' + route[i].weather.temp_unit+' ';        
      weather += route[i].weather.summary;        
    }
      
    var asn = '';
    if (route[i].asn) {
      asn = '<br/>ASN Org: ' + MailHopsUtils.htmlEncode(route[i].asn.autonomous_system_organization);
      asn += ' (<a href="https://dnschecker.org/asn-whois-lookup.php?query='+route[i].asn.autonomous_system_number+'" target="_blank" title="ASN Lookup">' + route[i].asn.autonomous_system_number + '</a>)'
    }

    // append child
    items.push('<div class="item"><div class="content"><div class="header"><img src="'+ icon + '" /> ' + header + weather +' <label class="ui circular label icon" style="float: right;">'+ (i + 1) +'</label></div><div class="description">'+ description + asn + '</div></div></div>');
  }

  var auth = '';
  if (!noauth && msg.message.auth.length) {
    for (var a = 0; a < msg.message.auth.length; a++){
      if (msg.message.auth[a].icon) {
        var add = '<div style="padding: 2px;"><label class="tiny ui label ' + msg.message.auth[a].color + '">' + msg.message.auth[a].type + ' ' + msg.message.auth[a].copy + '</label></div>';
        if (debug) {
          console.log("adding to auth (type icon): '" + add + "'");
        }
        auth += add;
      }
      else if (msg.message.auth[a].link) {
        var add = '';

        // We only check for a comma in case our base code failed to split
        // the header links up correctly.
        // Usually, it should work fine and add multiple buttons for
        // multiple links.
        if (-1 != msg.message.auth[a].link.indexOf(',')) {
          add = '<a class="tiny ui label ' + msg.message.auth[a].color + '" href="'+msg.message.auth[a].link.substr(0,msg.message.auth[a].link.indexOf(','))+'" target="_blank">' + msg.message.auth[a].type + '</a>';
        }
        else {
          add = '<a class="tiny ui label ' + msg.message.auth[a].color + '" href="'+msg.message.auth[a].link+'" target="_blank">' + msg.message.auth[a].type + '</a>';
        }
        if (debug) {
          console.log("adding to auth (type link): '" + add + "'");
        }
        auth += add;
      }
    }
  }

  // header
  if (!msg.message.error) {
    document.getElementById('hop-message-header').innerHTML = `${route.length} Hops`;
    if (sender && client) {
      document.getElementById('hop-message-header').innerHTML += ' over '+MailHopsUtils.getDistance(sender, client, unit) + ' ' + unit;
    }
  }

  // hop list
  document.getElementById('hop-list').innerHTML = items.join('');
  try {
    document.getElementById('mh-auth').innerHTML = auth;    
  } catch (error) {
    if(error)
      console.error('MailHops', error);
    // if auth has bad html load without auth
    if(!noauth)
      updateContent(msg, true);
  }
}


function renderRDAP(result, invalidated = false) {

    const panel = document.getElementById("mh-rdap");

    function put(id, value) {

        document.getElementById(id).textContent =
            value || "";
    }

    function date(value) {

        if (value === null || value === undefined)
            return "Unknown";

        const d = new Date(value);

        return Number.isFinite(d.getTime())
            ? d.toLocaleDateString()
            : "Unknown";
    }

    for (const id of [
        "rdap-domain",
        "rdap-owner",
        "rdap-created",
        "rdap-registrar",
        "rdap-checked",
        "rdap-reasons"
    ])
        put(id, "");

    panel.dataset.level = "gray";

    if (invalidated) {

        put("rdap-status", "Message changed. Reopen details.");

        return;
    }

    if (!result || result.status === "pending") {

        put("rdap-status", "Analysis pending...");

        return;
    }

    const level = result.risk?.level || "gray";

    const labels = {
        green: "No adverse RDAP signal detected",
        yellow: "Caution",
        orange: "Elevated risk or incomplete information",
        red: "Critical RDAP signals",
        gray: "Verification unavailable"
    };

    panel.dataset.level =
        result.stale && level !== "red"
            ? "yellow"
            : level;

    let status = labels[level] || labels.gray;

    if (result.stale)
        status = "Cached result - refreshing";

    if (result.status === "error")
        status = "RDAP lookup failed";

    put("rdap-status", status);

    const info = result.info || result.lastKnown;

    const domain =
        result.resolution?.rdapDomain ||
        result.hostname;

    if (domain)
        put("rdap-domain", "Domain: " + domain);

    if (info) {

        const owner = info.owner || {};

        const ownerLabels = {
            privacy: "Hidden by privacy service",
            hidden: "Redacted",
            unknown: "Not identified"
        };

        put(
            "rdap-owner",
            "Owner: " +
            (owner.name ||
             ownerLabels[owner.status] ||
             "Unknown")
        );

        const age = result.risk?.ageDays;

        put(
            "rdap-created",
            "Created: " + date(info.created) +
            (Number.isFinite(age)
                ? " (" + age + " days)"
                : "")
        );

        put(
            "rdap-registrar",
            "Registrar: " +
            (info.registrar || "Unknown")
        );

        if (!result.info)
            put(
                "rdap-status",
                status + " - last known information"
            );
    }

    if (result.lastChecked !== null &&
        result.lastChecked !== undefined)
        put(
            "rdap-checked",
            "Last checked: " + date(result.lastChecked)
        );

    const reasons = {
        OWNER_NOT_IDENTIFIED: "Owner not identified",
        CREATION_UNKNOWN: "Creation date unknown",
        DOMAIN_UNDER_30_DAYS: "Domain less than 30 days old",
        DOMAIN_UNDER_90_DAYS: "Domain less than 90 days old",
        DOMAIN_UNDER_ONE_YEAR: "Domain less than one year old",
        RECENT_CHANGE: "Recent registration data change",
        RECENT_TRANSFER: "Recent domain transfer",
        REGISTRATION_GRACE_PERIOD: "Registration grace period",
        LOOKUP_INCOMPLETE: "Incomplete RDAP response",
        SHARED_HOSTING_DOMAIN: "Shared hosting domain",
        DOMAIN_UNRESOLVED: "Domain cannot be resolved",
        SENDER_UNRESOLVED: "Sender cannot be resolved",
        ANALYSIS_FAILED: "Analysis failed",
        NOT_FOUND: "Domain not found"
    };

    put(
        "rdap-reasons",
        (result.risk?.reasons || [])
            .map(reason =>
                reasons[reason] ||
                reason.replace(/_/g, " ")
            )
            .join("\n")
    );
}
