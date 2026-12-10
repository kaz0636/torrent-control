// Some servers percent-encode the plain filename= value (ruTorrent itself
// decodes it the same way when it fetches a URL).
function decodePercent(value) {
    if (!/%[0-9a-f]{2}/i.test(value))
        return value;

    try {
        return decodeURIComponent(value);
    } catch (e) {
        return value;
    }
}

function parseFilenameFromContentDisposition(header) {
    if (!header) {
        return null;
    }

    // Try filename*= (RFC 5987) first
    const filenameStarMatch = header.match(/filename\*\s*=\s*(?:UTF-8|utf-8)'[^']*'([^;]+)/i);
    if (filenameStarMatch) {
        try {
            return decodeURIComponent(filenameStarMatch[1].trim());
        } catch (e) {}
    }

    // Try filename= (quoted)
    const filenameQuotedMatch = header.match(/filename\s*=\s*"([^"]+)"/i);
    if (filenameQuotedMatch) {
        return decodePercent(filenameQuotedMatch[1]);
    }

    // Try filename= (unquoted)
    const filenameUnquotedMatch = header.match(/filename\s*=\s*([^;]+)/i);
    if (filenameUnquotedMatch) {
        return decodePercent(filenameUnquotedMatch[1].trim());
    }

    return null;
}

function parseFilenameFromUrl(url) {
    try {
        const pathname = new URL(url).pathname;
        const segment = decodeURIComponent(pathname.split('/').pop());
        return segment.endsWith('.torrent') ? segment : null;
    } catch (e) {
        return null;
    }
}

function isCrossOrigin(url) {
    if (typeof location === 'undefined' || !location.origin || location.origin === 'null')
        return false;

    try {
        return new URL(url, location.href).origin !== location.origin;
    } catch (e) {
        return false;
    }
}

async function listener(request) {
    if (request.type !== 'fetchTorrent') {
        return;
    }

    const init = {
        headers: {
            'accept': 'application/x-bittorrent,application/octet-stream,*/*',
        },
    };

    // Fetch in page context first (sends the site's cookies like a normal
    // click). That fetch is bound by CORS, so a torrent hosted on another
    // origin (e.g. a tracker domain linked from a gallery site) fails there;
    // fall back to the extension's own fetch, which is not bound by CORS.
    // A cross-origin torrent would reach the server and only then be blocked
    // by CORS, wasting a whole round trip before the fallback downloads it
    // again. Skip the page-context fetch for those and go straight to the
    // extension's fetch.
    const contexts = [];
    if (typeof content !== 'undefined' && typeof content.fetch === 'function' && !isCrossOrigin(request.url))
        contexts.push((url, opts) => content.fetch(url, opts));
    contexts.push((url, opts) => fetch(url, {...opts, credentials: 'include'}));

    let lastError = null;
    for (const doFetch of contexts) {
        try {
            const response = await doFetch(request.url, init);

            const contentDisposition = response.headers.get('content-disposition');
            const filename = parseFilenameFromContentDisposition(contentDisposition)
                || parseFilenameFromUrl(request.url);

            return {
                ok: response.ok,
                status: response.status,
                statusText: response.statusText,
                filename: filename,
                content: await response.blob(),
            };
        } catch (e) {
            lastError = e;
        }
    }

    return {error: String(lastError && lastError.message || lastError)};
}

chrome.runtime.onMessage.addListener(listener);
