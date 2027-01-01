/*
* @author: Andrew Van Tassel
* @email: andrew@andrewvantassel.com
* @website: http://Mailhops.com
*/

class MailHops {
  msgURI = null
  isLoaded = false
  loading = false
  tabId = null
  options = {
    version: 'MailHops Plugin 4.5.0',
    api_key: '',
    owm_key: '',
    lang: 'en',
    unit: 'mi',
    theme: 'light',
    api_http: 'https://',
    api_host: 'api.Mailhops.com',
    travel_time_junk: false,
    extrainfo: false,
    debug: false,
    country_filter: []
  }
  message = {
    id: null
    , map_url: ''
    , time: null
    , date: new Date().toISOString()
    , hash: ''
    , secure: []
    , headers: []
    , auth: []
    , sender: {
      icon: '/images/refresh.png'
      , title: 'Loading...'
      , description: ''
    },
    error: ''
  }
  response = {}

  LOG(msg) {
    if (!this.options.debug)
      return;
    console.log(msg);
  }

  isCurrent = () => true;

  // Authentication analysis owned by this message generation.
  authPromise = undefined;

  authStatus = "legacy";
  authPresentationModel = null;
  authError = null;
  authListeners = new Set();

  writeAction = action => Promise.resolve()
    .then(() => {
      if (this.isCurrent()) return action();
    })
    .catch(() => {});

  async init(tabId, id, headers, isCurrent = () => true, writeAction, loadingAlreadyReset = false, authPromise = undefined, bypassCache = false) {
    if (writeAction) this.writeAction = writeAction;
    this.isCurrent = isCurrent;
    if (!this.isCurrent()) return;
    this.tabId = tabId;
    this.authPromise = authPromise;

    this.authStatus = authPromise === undefined
      ? "legacy"
      : "pending";

    this.authPresentationModel = null;
    this.authError = null;
    this.authListeners.clear();

    if (authPromise !== undefined) {
      void this.consumeAuthPromise(authPromise);
    }

    try {
      var data = await browser.storage.local.get([
        'api_key',
        'owm_key',
        'lang',
        'unit',
        'theme',
        'travel_time_junk',
        'extrainfo',
        'debug',
        'countries',
      ]);
      if (data.api_key) {
        this.options.api_key = data.api_key;
      }
      if (data.owm_key) {
        this.options.owm_key = data.owm_key;
      }
      if (data.lang) {
        this.options.lang = data.lang;
      }
      if (data.unit) {
        this.options.unit = data.unit;
      }
      if (data.theme) {
        this.options.theme = data.theme;
      }
      if (data.travel_time_junk && data.travel_time_junk != 'off') {
        this.options.travel_time_junk = Boolean(data.travel_time_junk);
      }
      if (data.extrainfo) {
        this.options.extrainfo = Boolean(data.extrainfo);
      }
      if (data.debug) {
        this.options.debug = Boolean(data.debug);
      }
      if (data.countries) {
        this.options.country_filter = data.countries.split(',');
      }
      this.LOG('load MailHops prefs');
      // reset message
      this.message = {
        id: id
        , map_url: ''
        , time: null
        , date: new Date().toISOString()
        , hash: ''
        , secure: []
        , headers: headers
        , auth: []
        , sender: {
          icon: '/images/refresh.png'
          , title: 'Loading...'
          , description: ''
        },
        error: ''
      };
      if (!this.isCurrent()) return;
      this.getRoute(loadingAlreadyReset, bypassCache);
    } catch (e) {
      this.LOG('Error loading MailHops prefs');
      return false;
    }
  }

  // Return the authentication state without starting analysis.
  getAuthSnapshot() {

    return {
      status: this.authStatus,
      model: this.authPresentationModel,
      error: this.authError
    };
  }

  // Subscribe to authentication state changes for this instance.
  subscribeAuth(listener) {

    if (typeof listener !== "function") {
      throw new TypeError("Invalid AUTH listener");
    }

    this.authListeners.add(listener);

    return () => {
      this.authListeners.delete(listener);
    };
  }

  // A popup failure must never interrupt authentication analysis.
  notifyAuth() {

    if (!this.isCurrent()) return;

    const snapshot = this.getAuthSnapshot();

    for (const listener of [...this.authListeners]) {

      if (!this.isCurrent()) return;

      if (!this.authListeners.has(listener))
        continue;

      try {
        listener(snapshot);
      } catch {
        // Isolate disconnected or failing consumers.
      }
    }
  }

  // Consume the shared analysis without delaying legacy routing.
  async consumeAuthPromise(promise) {

    const isCurrent = this.isCurrent;

    const current = () =>
      this.isCurrent === isCurrent &&
      isCurrent() &&
      this.authPromise === promise;

    try {

      const analysis = await promise;

      if (!current()) return false;

      const model = MailAuthPresentation.build(analysis);

      if (!current()) return false;

      this.authPresentationModel = model;
      this.authStatus = model.status;
      this.authError = model.status === "error"
        ? (model.reason || "INVALID_ANALYSIS")
        : null;

      this.notifyAuth();

      return true;

    } catch {

      if (!current()) return false;

      this.authPresentationModel = null;
      this.authStatus = "error";
      this.authError = "AUTH_PRESENTATION_UNAVAILABLE";

      this.notifyAuth();

      return false;
    }
  }

  updateAction(method, details) {
    if (!this.isCurrent()) return;
    void this.writeAction(() =>
      browser.messageDisplayAction[method](details)
    );
  }

  async getRoute(
    loadingAlreadyReset = false,
    bypassCache = false
  ) {
    if (!this.isCurrent() || this.loading) return;

    try {
      await this.getRouteInternal(
        loadingAlreadyReset, bypassCache
      );
    } catch (e) {
      this.loading = false;

      if (!this.isCurrent()) return;

      this.LOG('Error processing MailHops route: ' + e);

      this.error();

      this.isLoaded = true;
    }
  }

  async getRouteInternal(
    loadingAlreadyReset,
    bypassCache = false
  ) {
    this.isLoaded = false;
    this.loading = true;
    // The Bootstrap may have already queued the loading state.
    if (!loadingAlreadyReset) {
      this.updateAction("setPopup", { popup: '', tabId: this.tabId });
      this.updateAction("setIcon", { path: '/images/refresh.png', tabId: this.tabId });
      this.updateAction("setTitle", { title: 'Loading...', tabId: this.tabId });
    }

    //IP regex
    var regexIp = /(1\d{0,2}|2(?:[0-4]\d{0,1}|[6789]|5[0-5]?)?|[3-9]\d?|0)\.(1\d{0,2}|2(?:[0-4]\d{0,1}|[6789]|5[0-5]?)?|[3-9]\d?|0)\.(1\d{0,2}|2(?:[0-4]\d{0,1}|[6789]|5[0-5]?)?|[3-9]\d?|0)\.(1\d{0,2}|2(?:[0-4]\d{0,1}|[6789]|5[0-5]?)?|[3-9]\d?|0)(\/(?:[012]\d?|3[012]?|[456789])){0,1}$/;
    var regexAllIp = /(1\d{0,2}|2(?:[0-4]\d{0,1}|[6789]|5[0-5]?)?|[3-9]\d?|0)\.(1\d{0,2}|2(?:[0-4]\d{0,1}|[6789]|5[0-5]?)?|[3-9]\d?|0)\.(1\d{0,2}|2(?:[0-4]\d{0,1}|[6789]|5[0-5]?)?|[3-9]\d?|0)\.(1\d{0,2}|2(?:[0-4]\d{0,1}|[6789]|5[0-5]?)?|[3-9]\d?|0)(\/(?:[012]\d?|3[012]?|[456789])){0,1}/g;
    var regexIPV6 = /s*((([0-9A-Fa-f]{1,4}:){7}([0-9A-Fa-f]{1,4}|:))|(([0-9A-Fa-f]{1,4}:){6}(:[0-9A-Fa-f]{1,4}|((25[0-5]|2[0-4]d|1dd|[1-9]?d)(.(25[0-5]|2[0-4]d|1dd|[1-9]?d)){3})|:))|(([0-9A-Fa-f]{1,4}:){5}(((:[0-9A-Fa-f]{1,4}){1,2})|:((25[0-5]|2[0-4]d|1dd|[1-9]?d)(.(25[0-5]|2[0-4]d|1dd|[1-9]?d)){3})|:))|(([0-9A-Fa-f]{1,4}:){4}(((:[0-9A-Fa-f]{1,4}){1,3})|((:[0-9A-Fa-f]{1,4})?:((25[0-5]|2[0-4]d|1dd|[1-9]?d)(.(25[0-5]|2[0-4]d|1dd|[1-9]?d)){3}))|:))|(([0-9A-Fa-f]{1,4}:){3}(((:[0-9A-Fa-f]{1,4}){1,4})|((:[0-9A-Fa-f]{1,4}){0,2}:((25[0-5]|2[0-4]d|1dd|[1-9]?d)(.(25[0-5]|2[0-4]d|1dd|[1-9]?d)){3}))|:))|(([0-9A-Fa-f]{1,4}:){2}(((:[0-9A-Fa-f]{1,4}){1,5})|((:[0-9A-Fa-f]{1,4}){0,3}:((25[0-5]|2[0-4]d|1dd|[1-9]?d)(.(25[0-5]|2[0-4]d|1dd|[1-9]?d)){3}))|:))|(([0-9A-Fa-f]{1,4}:){1}(((:[0-9A-Fa-f]{1,4}){1,6})|((:[0-9A-Fa-f]{1,4}){0,4}:((25[0-5]|2[0-4]d|1dd|[1-9]?d)(.(25[0-5]|2[0-4]d|1dd|[1-9]?d)){3}))|:))|(:(((:[0-9A-Fa-f]{1,4}){1,7})|((:[0-9A-Fa-f]{1,4}){0,5}:((25[0-5]|2[0-4]d|1dd|[1-9]?d)(.(25[0-5]|2[0-4]d|1dd|[1-9]?d)){3}))|:)))(%.+)?s*/g;

    var headReceived = this.message.headers['received'] || [];
    var headDate = this.message.headers['date'] ? this.message.headers['date'][0] : '';
    var headXReceived = this.message.headers['x-received'] ? this.message.headers['x-received'][0] : '';
    var headXOrigIP = this.message.headers['x-originating-ip'] ? this.message.headers['x-originating-ip'][0] : '';
    // auth box
    var headXMailer = this.message.headers['x-mailer'] ? this.message.headers['x-mailer'][0] : '';
    var headUserAgent = this.message.headers['user-agent'] ? this.message.headers['user-agent'][0] : '';
    var headXMimeOLE = this.message.headers['x-mimeole'] ? this.message.headers['x-mimeole'][0] : '';
    var headReceivedSPF = this.message.headers['received-spf'] ? this.message.headers['received-spf'][0] : '';
    var headAuth = this.message.headers['authentication-results'] ? this.message.headers['authentication-results'][0] : '';
    var headListUnsubscribe = this.message.headers['list-unsubscribe'] ? this.message.headers['list-unsubscribe'][0] : '';

    var all_ips = new Array();
    var rline = '';
    var firstDate = headDate;
    var lastDate;
    //empty secure and time
    this.message.secure = [];
    this.message.time = null;
    try {
      this.message.date = new Date(headDate).toISOString();
    } catch (error) {
      headDate = headDate.substring(0, headDate.lastIndexOf(' '));
    }
    try {
      this.message.date = new Date(headDate).toISOString();
    } catch (error) {
      headDate = new Date();
    }

    // The shared AUTH engine replaces historical DKIM/SPF parsing.
    // Preserve List-Unsubscribe and the standalone legacy interface.
    const sharedAuth = this.authPromise !== undefined;

    this.message.auth = this.auth(
      headXMailer,
      headUserAgent,
      headXMimeOLE,
      sharedAuth ? '' : headAuth,
      sharedAuth ? '' : headReceivedSPF,
      headListUnsubscribe
    );

    //loop through the received headers and parse for IP addresses
    if (Boolean(headReceived)) {
      var received_ips = new Array();
      for (var h = 0; h < headReceived.length; h++) {
        //build the received line by concat until semi-colon ; date/time
        rline += headReceived[h];
        if (headReceived[h].indexOf(';') === -1)
          continue;
        // first and last dates are used to calculate time traveled
        if (rline.indexOf(';') !== -1) {
          if (!firstDate)
            firstDate = rline.substring(rline.indexOf(';') + 1).trim();
          if (!lastDate)
            lastDate = rline.substring(rline.indexOf(';') + 1).trim();
        }

        // IPV6 check
        rline = rline.replace(/\[IPv6\:/g, '[');
        if (rline.match(regexIPV6)) {
          all_ips.unshift(rline.match(regexIPV6)[0]);
          //reset the line
          rline = '';
          continue;
        }
        // parse IPs out of Received line
        received_ips = rline.match(regexAllIp);
        //continue if no IPs found
        if (!received_ips) {
          //reset the line
          rline = '';
          continue;
        }
        //get unique IPs for each Received header
        received_ips = received_ips.filter(function (item, pos) {
          return received_ips.indexOf(item) === pos;
        });
        for (var r = received_ips.length; r >= 0; r--) {
          if (regexIp.test(received_ips[r]) && this.testIP(received_ips[r], rline)) {
            all_ips.unshift(received_ips[r]);
          }
        }
        //reset the line
        rline = '';
      }
    }

    // parse dates
    if (firstDate && firstDate.indexOf('(') !== - 1)
      firstDate = firstDate.substring(0, firstDate.indexOf('(')).trim();
    if (lastDate && lastDate.indexOf('(') !== -1)
      lastDate = lastDate.substring(0, lastDate.indexOf('(')).trim();
    if (firstDate && lastDate) {
      try {
        firstDate = new Date(firstDate);
        lastDate = new Date(lastDate);
        this.message.time = lastDate - firstDate;
      } catch (e) {
        this.LOG('travel dates parse Error: ' + JSON.stringify(e));
        this.message.time = null;
      }
    } else {
      this.message.time = null;
    }

    //get the originating IP address
    if (Boolean(headXOrigIP)) {
      headXOrigIP = headXOrigIP.replace(/\[IPv6\:/g, '[');
      //IPV6 check
      if (headXOrigIP.match(regexIPV6)) {
        var ip = headXOrigIP.match(regexIPV6)
        if (Boolean(ip) && ip.length && all_ips.indexOf(ip[0]) == -1)
          all_ips.unshift(ip[0]);
      } else {
        var ip = headXOrigIP.match(regexAllIp);
        if (Boolean(ip) && ip.length && all_ips.indexOf(ip[0]) == -1)
          all_ips.unshift(ip[0]);
      }
    }
    if (all_ips.length) {
      // set the message hash
      this.message.hash = btoa(this.message.date + '' + all_ips.join(','));
      const cached = bypassCache
        ? false
        : await this.getCacheResponse();

      if (!this.isCurrent()) {
        this.loading = false;
        return;
      }
      if (cached) {
        this.displayRoute(cached);
        this.isLoaded = true;
        this.loading = false;
      } else {
        this.lookupRoute(all_ips.join(','));
      }
    } else {
      this.clear();
    }
  };

  //another ip check, dates will throw off the regex
  testIP(ip, header) {
    var validIP = true;

    try {
      var firstchar = header.substring(header.indexOf(ip) - 1);
      firstchar = firstchar.substring(0, 1);
      var lastchar = header.substring((header.indexOf(ip) + ip.length));
      lastchar = lastchar.substring(0, 1);

      if (firstchar.match(/\.|\d|\-/)
        || lastchar.match(/\.|\d|\-/)
        || (firstchar == '?' && lastchar == '?')
        || (firstchar == ':' || lastchar == ':')
        || lastchar == ';'
        || header.toLowerCase().indexOf(' id ' + ip) !== -1
        || parseInt(ip.substring(0, ip.indexOf('.'))) >= 240 //IANA-RESERVED
      ) {
        //only if there is one instance of this IP
        if (header.indexOf(ip) == header.lastIndexOf(ip))
          validIP = false;
      } else if (header.indexOf('using SSL') !== -1
        || header.indexOf('using TLS') !== -1
        || header.indexOf('version=TLSv1/SSLv3') !== -1
      ) {
        //check if this IP was part of a secure transmission
        this.message.secure.push(ip);
      }
    } catch (e) {
      this.LOG('testIP Error: ' + JSON.stringify(e));
    }
    return validIP;
  }

  clear() {
    this.message.sender = {
      title: 'Local',
      countryCode: '',
      icon: '/images/local.png'
    };
    this.updateAction("setIcon", { path: this.message.sender.icon, tabId: this.tabId });
    this.updateAction("setTitle", { title: this.message.sender.title, tabId: this.tabId });
    this.isLoaded = true;
    this.loading = false;
  }

  error(status, data) {
    this.message.error = (data && data.error && data.error.message) ? data && data.error.message : 'Service Unavailable';
    this.message.sender = {
      title: (data && data.error && data.error.message) ? data && data.error.message : 'Service Unavailable',
      countryCode: '',
      icon: '/images/auth/error.png'
    };
    this.updateAction("setIcon", { path: this.message.sender.icon, tabId: this.tabId });
    this.updateAction("setTitle", { title: this.message.sender.title, tabId: this.tabId });
  }

  extractMaybeQuotedValue(line, key) {
    let ret = [ ];
    let new_line = line;

    console.assert (key.length);

    // The possible combinations we might be interested in.
    let dQuote = new RegExp (key + '="(.*?)"');
    let sQuote = new RegExp (key + "='(.*?)'");
    let nQuote = new RegExp (key + '=(.*?)(?:\\s|$)');

    let match = line.match (dQuote);
    if (null !== match) {
      ret.push (match[1]);
    }

    if (!ret.length) {
      match = line.match (sQuote);
      if (null !== match) {
        ret.push (match[1]);
      }
    }

    if (!ret.length) {
      match = line.match (nQuote);
      if (null !== match) {
        ret.push (match[1]);
      }
    }

    if (ret.length) {
      // Match length must be non-zero.
      console.assert (match[0].length);

      // Drop data leading up to the match.
      new_line = new_line.substring (match.index);

      // Drop the match itself.
      new_line = new_line.substring (match[0].length);

      // Add to return value.
      ret.push (new_line);
    }

    return ret;
  }

  extractAuthState(line, key, includeSection = false) {
    if (key !== "dkim" && key !== "spf") {
      return [];
    }

    if (typeof line !== "string") {
      return [];
    }

    const fws = "(?:[ \\t]|\\r\\n(?=[ \\t]))*";

    const method = new RegExp(
      "^" + key + "(?:/([0-9]+))?" +
      fws + "=" + fws, "i"
    );

    let depth = 0;
    let quote = "";
    let escaped = false;
    let sectionStart = true;
    let result = null;
    let sectionDataStart = 0;

    const finish = (sectionEnd) => {
      if (!result) return [];

      if (!includeSection) return result;

      return [
        result[0],
        result[1],
        line.substring(sectionDataStart, sectionEnd)
      ];
    };

    // Scan authentication sections in their original order.
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];

      if (escaped) {
        escaped = false;
        continue;
      }

      if (depth > 0) {
        if (ch === "\\") {
          escaped = true;
        } else if (ch === "(") {
          depth++;
        } else if (ch === ")") {
          depth--;
        }

        continue;
      }

      if (quote) {
        if (ch === "\\") {
          escaped = true;
        } else if (ch === quote) {
          quote = "";
        }

        continue;
      }

      if (ch === "(") {
        depth = 1;
        continue;
      }

      if (ch === ")") {
        return result ? ["invalid", ""] : [];
      }

      if (ch === ";") {
        if (result) return finish(i);

        sectionStart = true;
        continue;
      }

      if (sectionStart) {
        if (/\s/.test(ch)) continue;

        sectionStart = false;

        const prefix = line.substring(i).match(method);

        if (prefix) {
          // Only the default method version is supported.
          if (prefix[1] !== undefined &&
              prefix[1] !== "1") {
            return ["invalid", ""];
          }

          const value = line.substring(
            i + prefix[0].length
          );

          const match = value.match(
            /^(?:"([a-z0-9_-]+)"|'([a-z0-9_-]+)'|([a-z0-9_-]+))(?=$|[\s;(])/i
          );

          if (!match) {
            return ["invalid", ""];
          }

          const state = (
            match[1] || match[2] || match[3]
          ).toLowerCase();

          result = [
            state,
            value.substring(match[0].length)
          ];

          // Continue scanning the remainder of this section
          // to detect unclosed comments or quoted strings.
          sectionDataStart =
            i + prefix[0].length + match[0].length;

          i = sectionDataStart - 1;
          continue;
        }
      }

      if (ch === '"') {
        quote = ch;
      }
    }

    if (depth || quote || escaped) {
      return result ? ["invalid", ""] : [];
    }

    return finish(line.length);
  }

  sanitizeString(str) {
    return str.replace (/\t/g, ' ').replace (/\s+/g, ' ').replace (/</g, '&lt;').replace (/>/g, '&gt;').trim ();
  }

  authPresentation(state) {
    switch (state) {
      case "pass":
        return {color:"green", icon:"pass"};

      case "fail":
      case "hardfail":
      case "permerror":
        return {color:"red", icon:state};

      case "softfail":
      case "temperror":
        return {color:"yellow", icon:state};

      case "policy":
        return {color:"yellow", icon:"temperror"};

      case "none":
      case "neutral":
        return {color:"grey", icon:state};

      default:
        return {color:"red", icon:"error"};
    }
  }

  auth(header_xmailer, header_useragent, header_xmimeole, header_auth, header_spf, header_unsubscribe) {
    let auth = [];
    var color = 'green';
    //SPF
    if (header_spf) {
      // Compact whitespace, make sure addresses enclosed in <> parse as valid
      // XHTMl later on.
      header_spf = this.sanitizeString (header_spf);
    }
    //Authentication-Results
    //http://tools.ietf.org/html/rfc8601
    if (header_auth) {
      this.LOG ('Authentication-Results header found, parsing...\n');
      const dkim = this.extractAuthState(
        header_auth, "dkim", true
      );

      const spf = this.extractAuthState(
        header_auth, "spf", true
      );

      const gotDkimState = dkim.length > 0;
      const gotSpfState = spf.length > 0;

      let dkimState = dkim[0] || "";
      let spfState = spf[0] || "";

      let dkimReason = "";
      let spfReason = "";

      let dkimAux = "";
      let spfAux = "";

      if (gotDkimState) {
        let work = dkim[2] || "";

        const extract = this.extractMaybeQuotedValue(
          work, "reason"
        );

        if (extract.length) {
          dkimReason = extract[0];
          work = extract[1];
        }

        const keyData = work.match(
          /\(\d+-bit key(?:; .+?)?\)/
        );

        if (keyData) {
          if (dkimReason.length) dkimReason += " ";
          dkimReason += keyData[0];

          work = work.substring(
            keyData.index + keyData[0].length
          );
        }

        const parenReason = work.match(/\(.+?\)/);

        if (parenReason) {
          if (dkimReason.length) dkimReason += " ";
          dkimReason += parenReason[0];

          work = work.substring(
            parenReason.index + parenReason[0].length
          );
        }

        dkimAux = work;
      }

      if (gotSpfState) {
        let work = spf[2] || "";

        const parenReason = work.match(/\(.+?\)/);

        if (parenReason) {
          spfReason = parenReason[0];

          work = work.substring(
            parenReason.index + parenReason[0].length
          );
        }

        spfAux = work;
      }
      if (gotDkimState) {
        // Just sanitize our data.
        dkimState = this.sanitizeString (dkimState);
        dkimReason = this.sanitizeString (dkimReason);
        dkimAux = this.sanitizeString (dkimAux);

        var copy = dkimState;
        if (dkimReason.length) {
          copy += ' - ' + dkimReason;
        }
        if ((this.options.extrainfo) && (dkimAux.length)) {
          copy += '\n<br />' + dkimAux;
        }
        copy += '\n<br />\n<br />' + MailHopsUtils.dkim(dkimState).trim();

        this.LOG ("DKIM state and data: " + copy);
        const presentation = this.authPresentation(dkimState);
        auth.push({
          type: 'DKIM',
          color: presentation.color,
          icon: '/images/auth/' + presentation.icon + '.png',
          copy: copy
        });
      }
      if (gotSpfState) {
        spfState = this.sanitizeString (spfState);
        spfReason = this.sanitizeString (spfReason);
        spfAux = this.sanitizeString (spfAux);

        var copy = spfState;
        if (spfReason.length) {
          copy += ' ' + spfReason;
        }
        if ((this.options.extrainfo) && (spfAux.length)) {
          copy += '\n<br />' + spfAux;
        }
        copy += '\n<br />\n<br />' + MailHopsUtils.spf(spfState).trim();

        const presentation = this.authPresentation(spfState);
        this.LOG ("SPF state and data: " + copy);
        auth.push({
          type: 'SPF',
          color: presentation.color,
          icon: '/images/auth/' + presentation.icon + '.png',
          copy: copy
        });
      }
    }
    if (header_unsubscribe) {
      var unsubscribeArr = header_unsubscribe.split(',');

      for (var i = 0; i < unsubscribeArr.length; ++i) {
        auth.push({
          type: 'Unsubscribe',
          color: 'grey',
          link: unsubscribeArr[i].replace(/</, '').replace(/>/, '').trim()
        });
      }
    }
    return auth;
  }

  //mailhops lookup
  lookupRoute(header_route) {
    let mailHop = this;

    let lookupURL = '?' + MailHopsUtils.getAPIUrlParams(this.options) + '&r=' + String(header_route) + '&l=' + this.options.lang + '&u=' + this.options.unit;

    if (this.options.owm_key != '')
      lookupURL += '&owm_key=' + this.options.owm_key;
    if (this.message.time != null)
      lookupURL += '&t=' + this.message.time;
    if (this.message.date != null)
      lookupURL += '&d=' + this.message.date;

    this.message.map_url = MailHopsUtils.getAPIUrl() + '/map/' + lookupURL;

    //call mailhops api for lookup
    var xmlhttp = new XMLHttpRequest();
    xmlhttp.open("GET", MailHopsUtils.getAPIUrl() + '/lookup/' + lookupURL, true);

    // Bound the legacy geographic request duration.
    xmlhttp.timeout = 10000;

    // Several terminal XHR events may describe the same failure.
    let completed = false;

    const finish = (processResponse) => {
      if (completed) return;

      completed = true;

      if (!mailHop.isCurrent()) {
        mailHop.loading = false;
        return;
      }

      try {
        processResponse();
      } catch (e) {
        mailHop.LOG(e);
        mailHop.error();
      } finally {
        mailHop.isLoaded = true;
        mailHop.loading = false;
      }
    };

    const networkFailure = () => {
      finish(() => {
        mailHop.error();
      });
    };

    xmlhttp.onreadystatechange = function () {
      if (xmlhttp.readyState !== 4) return;

      finish(() => {
        if (xmlhttp.status === 0) {
          mailHop.error();
          return;
        }

        let data = JSON.parse(xmlhttp.responseText);

        if (xmlhttp.status === 200) {
          mailHop.cacheResponse(data.response);
          mailHop.displayRoute(data.response);
          //tag the result
          mailHop.tagResults(data, data.response.route);
        } else {
          if (data && data.error) {
            mailHop.LOG(JSON.stringify(data.error));
          }

          // Every non-success HTTP response must display an error.
          mailHop.error(xmlhttp.status, data);
        }
      });
    };

    xmlhttp.ontimeout = networkFailure;
    xmlhttp.onerror = networkFailure;
    xmlhttp.onabort = networkFailure;

    xmlhttp.send(null);
  }

  displayRoute(response) {
    this.response = response;
    this.message.sender = MailHopsUtils.getSender(response.route);

    if (this.message.sender) {
      this.updateAction("setIcon", { path: this.message.sender.icon, tabId: this.tabId });
      this.updateAction("setTitle", { title: this.message.sender.title, tabId: this.tabId });
    } else {
      this.updateAction("setIcon", { path: '/images/local.png', tabId: this.tabId });
      this.updateAction("setTitle", { title: 'Local', tabId: this.tabId });
    }
  }

  // keep a daily cache
  async cacheResponse(response) {

    const hash = this.message.hash;
    const messageId = this.message.id;
    const generation = this.isCurrent;

    const current = () =>
      this.isCurrent === generation &&
      generation() &&
      this.message.id === messageId &&
      this.message.hash === hash;

    try {

      const stored = await MailHopsLegacyCache
        .shared()
        .put(hash,response,current);

      if (stored && current()) {

        this.LOG('Cached Message ' + messageId +
          ' hash ' + hash);
      }

    } catch (e) {

      this.LOG('Error writing MailHops cache: ' + e);
    }
  }

  // Read through the shared daily cache.
  async getCacheResponse() {

    const hash = this.message.hash;
    const messageId = this.message.id;
    const generation = this.isCurrent;

    const current = () =>
      this.isCurrent === generation &&
      generation() &&
      this.message.id === messageId &&
      this.message.hash === hash;

    try {

      const cached = await MailHopsLegacyCache
        .shared()
        .get(hash,current);

      if (!current() || !cached)
        return false;

      this.LOG('Found Cached Message ' + hash);

      return cached;

    } catch (e) {

      this.LOG('Error reading MailHops cache: ' + e);

      return false;
    }
  };

  async markAsJunk() {
    if (!this.isCurrent()) return;

    try {
      await messenger.messages.update(
        this.message.id, { 'junk': true }
      );
    } catch (e) {
      this.LOG("Error marking message as junk: " + e);
    }
  }

  tagResults(results, route) {
    if (!results) {
      return false;
    }

    if (!this.isCurrent()) return;

    let shouldMarkAsJunk = false;

    try {
      if (Boolean(this.options.travel_time_junk) &&
          this.message.time != null &&
          this.message.time > 10000) {

        shouldMarkAsJunk = true;

        this.LOG("Junk: Travel time match for " + this.message.time);
      }

      if (this.options.country_filter.length &&
          this.message.sender &&
          this.message.sender.countryCode) {

        if (this.options.country_filter.indexOf(
          this.message.sender.countryCode.toUpperCase()
        ) != -1) {

          shouldMarkAsJunk = true;

          this.LOG("Junk: Country code match for " + this.message.sender.countryCode);
        }
      }
    } catch (e) {
      this.LOG("Error tagResults: " + e);
    }

    if (shouldMarkAsJunk) {
      void this.markAsJunk();
    }
  }
}
