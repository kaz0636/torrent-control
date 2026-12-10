import BaseClient from './baseclient.js';
import {safeTorrentFilename} from '../util.js';

export default class ruTorrentApi extends BaseClient {

    constructor(serverSettings) {
        super();

        this.settings = serverSettings;
    }

    logIn() {
        const {username, password, hostname, clientOptions} = this.settings;

        // ruTorrent's CSRF check ($enableCSRFCheck) refuses a POST whose
        // Origin/Referer is not the ruTorrent host. Requests from the extension
        // carry Origin: moz-extension://..., so present ruTorrent's own origin.
        this._attachCsrfHeaders();

        // No authentication provided
        if (!(username && password))
            return Promise.resolve();

        // HTTP Basic Auth
        if (!clientOptions.authType || clientOptions.authType === 'httpAuth') {
            this.addAuthRequiredListener(username, password);

            return Promise.resolve();
        }

        // Form Auth
        return new Promise((resolve, reject) => {
            fetch(hostname, {
                method: 'GET',
                credentials: 'include',
            })
            .then((response) => {
                response.text().then((html) => {
                    const page = (new DOMParser()).parseFromString(html, 'text/html');

                    // Use HTML autocomplete attributes to complete many different login forms
                    // regardless of what they look like
                    const usernameInput = page.querySelector('[autocomplete="username"]');
                    const passwordInput = page.querySelector('[autocomplete="current-password"]');

                    // Failed to detect Form Auth
                    // a. This endpoint does not use Form Auth
                    // b. Form Auth used but already logged in
                    // In both cases, do nothing
                    if (usernameInput === null || passwordInput === null) {
                        resolve();
                        return;
                    }

                    // Populate the username and password fields
                    usernameInput.value = username;
                    passwordInput.value = password;

                    // DOMParser scopes relative to the extension
                    // Inject a base tag saying the scope should be relative to the
                    // login page we fetched
                    const base = page.createElement('base');
                    base.href = response.url;
                    page.head.appendChild(base);

                    // Submit the login form
                    let loginForm = new FormData(passwordInput.form);
                    fetch(passwordInput.form.action, {
                        method: passwordInput.form.method.toUpperCase(),
                        credentials: 'include',
                        body: loginForm,
                    })
                    .then((response) => {
                        // Indicate failure from a bad response code
                        if (response.status >= 400)
                            throw new Error(chrome.i18n.getMessage('loginError'));

                        response.text().then((html) => {
                            const after_login = (new DOMParser()).parseFromString(html, 'text/html');
                            if (after_login.querySelector('[autocomplete="current-password"]')) {
                                // If the next page after logging in is still asking for the password
                                // It's quite likely we failed to login
                                throw new Error(chrome.i18n.getMessage('loginError'));
                            } else{
                                // No more input asking for a password autocomplete
                                // (hopefully) means we logged in successfully
                                resolve();
                            }
                        })
                    })
                    .catch((error) => reject(error));
                })
                .catch((error) => reject(error));
            })
            .catch((error) => reject(error));
        });
    }

    _attachCsrfHeaders() {
        const {hostname} = this.settings;

        if (this.listeners.onBeforeSendHeaders)
            return;

        let origin;
        try {
            origin = new URL(hostname).origin;
        } catch (e) {
            return;
        }

        const basicAuth = this._getBasicAuthHeader();

        this.addBeforeSendHeadersEventListener((details) => {
            // Only touch requests this extension makes, not the user's own tabs
            if (details.tabId !== -1)
                return {};

            let requestHeaders = this.filterHeaders(details.requestHeaders, [
                'origin',
                'referer',
            ]);

            requestHeaders.push({name: 'Origin', value: origin});
            requestHeaders.push({name: 'Referer', value: hostname});

            // Send HTTP Basic credentials up front instead of waiting for a
            // 401 challenge, which costs an extra round trip and uploads the
            // torrent twice. Leave any Authorization the browser already set
            // (cached or Digest) alone; onAuthRequired still handles 401s.
            if (basicAuth && !requestHeaders.some((header) => header.name.toLowerCase() === 'authorization'))
                requestHeaders.push({name: 'Authorization', value: basicAuth});

            return {requestHeaders: requestHeaders};
        });
    }

    _getBasicAuthHeader() {
        const {username, password, clientOptions} = this.settings;
        const authType = clientOptions && clientOptions.authType;

        if (!(username && password) || (authType && authType !== 'httpAuth'))
            return null;

        // UTF-8 encode so non-ASCII credentials survive btoa()
        const bytes = new TextEncoder().encode(username + ':' + password);
        let binary = '';
        bytes.forEach((byte) => binary += String.fromCharCode(byte));

        return 'Basic ' + btoa(binary);
    }

    logOut() {
        this.removeEventListeners();

        return Promise.resolve();
    }

    addTorrent(torrent, options = {}) {
        const filename = safeTorrentFilename(options.filename);

        // ruTorrent reports a bare "Failed" when it cannot store the upload
        // under the given name (or rTorrent refuses the load). If a name
        // taken from the site was used, try once more with a neutral one
        // before giving up.
        return this._addTorrentFile(torrent, options, filename || 'temp.torrent')
            .catch((error) => {
                if (filename && error.ruTorrentResult === 'Failed')
                    return this._addTorrentFile(torrent, options, 'temp.torrent');

                throw error;
            });
    }

    _addTorrentFile(torrent, options, filename) {
        const {hostname} = this.settings;

        return new Promise((resolve, reject) => {
            let form = new FormData();
            form.append('torrent_file[]', torrent, filename);

            if (options.paused)
                form.append('torrents_start_stopped', options.paused.toString());

            if (options.path)
                form.append('dir_edit', options.path);

            if (options.label)
                form.append('label', options.label);

            if (options.fast_resume)
                form.append('fast_resume', '1');

            fetch(hostname + 'php/addtorrent.php?json=1', {
                method: 'POST',
                credentials: 'include',
                body: form
            })
            .then(this.parseJsonResponse)
            .then((json) => {
                if (json.result && json.result === 'Success')
                    resolve();
                else {
                    const error = new Error(chrome.i18n.getMessage('torrentAddError', json.result || ''));
                    error.ruTorrentResult = json.result;
                    throw error;
                }
            })
            .catch((error) => reject(error));
        });
    }

    addTorrentUrl(url, options = {}) {
        const {hostname} = this.settings;

        let params = new URLSearchParams();
        params.append('json', '1');
        params.append('url', url);

        if (options.paused)
            params.append('torrents_start_stopped', options.paused.toString());

        if (options.path)
            params.append('dir_edit', options.path);

        if (options.label)
            params.append('label', options.label);

        if (options.fast_resume)
            params.append('fast_resume', '1');

        return new Promise((resolve, reject) => {
            fetch(hostname + 'php/addtorrent.php?' + params.toString(), {
                method: 'GET',
                credentials: 'include'
            })
            .then(this.parseJsonResponse)
            .then((json) => {
                if (json.result && json.result === 'Success')
                    resolve();
                else
                    throw new Error(chrome.i18n.getMessage('torrentAddError', json.result || ''));
            })
            .catch((error) => reject(error));
        });
    }

    addRssFeed(url) {
        const {hostname} = this.settings;

        return new Promise((resolve, reject) => {
            let form = new FormData();
            form.append('mode', 'add');
            form.append('url', url);
            form.append('label', '');

            fetch(hostname + 'plugins/rss/action.php', {
                method: 'POST',
                credentials: 'include',
                body: form
            })
            .then(this.parseJsonResponse)
            .then((json) => {
                if (json.errors.length === 0)
                    resolve();
                else
                    throw new Error(chrome.i18n.getMessage('rssFeedAddError', json.result || ''));
            })
            .catch((error) => reject(error));
        });
    }
}
