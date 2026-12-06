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
        return filenameQuotedMatch[1];
    }

    // Try filename= (unquoted)
    const filenameUnquotedMatch = header.match(/filename\s*=\s*([^;]+)/i);
    if (filenameUnquotedMatch) {
        return filenameUnquotedMatch[1].trim();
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

async function listener(request) {
    if (request.type !== 'fetchTorrent') {
        return;
    }

    const fetchOptions = {
        headers: {
            'accept': 'application/x-bittorrent,application/octet-stream,*/*',
        },
    };

    try {
        let response;
        const hasPageFetch = typeof content !== 'undefined' && typeof content.fetch === 'function';

        if (hasPageFetch) {
            try {
                response = await content.fetch(request.url, fetchOptions);
            } catch (e) {
                // Page-context fetch is subject to the page's CORS rules; retry
                // with the extension's own fetch before giving up.
                response = await globalThis.fetch(request.url, fetchOptions);
            }
        } else {
            response = await globalThis.fetch(request.url, fetchOptions);
        }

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
        // Error objects (especially ones created in the page context) may not
        // survive runtime messaging, which would leave the background script
        // without a response. Send a plain object instead.
        return {
            error: (e && e.message) ? String(e.message) : String(e),
        };
    }
}

chrome.runtime.onMessage.addListener(listener);
