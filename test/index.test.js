import sinon from 'sinon';

import {
    fetchTorrent,
    notification,
    flushNotifications,
} from '../src/index.js';

import {
    getTestTorrent,
    getTestHtml,
} from './helpers.js';

describe('Main tests', () => {
    beforeEach(() => {
        chrome.flush();
    });

    it('fetchTorrent', async () => {
        const testTorrent = await getTestTorrent();

        chrome.tabs.get.withArgs(2).yields({});
        chrome.tabs.sendMessage.yields({
            ok: true,
            status: 200,
            statusText: 'OK',
            filename: 'ubuntu-20.04-desktop-amd64.torrent',
            content: testTorrent,
        });

        const responseData = await fetchTorrent('https://example.com/ubuntu-20.04-desktop-amd64.torrent', 2);

        expect(responseData).to.deep.equal({
            torrent: testTorrent,
            torrentName: 'ubuntu-20.04-desktop-amd64.iso',
            filename: 'ubuntu-20.04-desktop-amd64.torrent',
        })

        expect(chrome.tabs.get.calledOnce).to.equal(true);
        expect(chrome.tabs.sendMessage.calledOnce).to.equal(true);
    });

    it('fetchTorrent Network error', async () => {
        chrome.tabs.get.withArgs(3).yields({});
        chrome.tabs.sendMessage.yields(new Error('NetworkError when attempting to fetch resource.'));

        try {
            await fetchTorrent('https://example.com/test.torrent', 3);
        } catch (e) {
            expect(e.message).to.equal('NetworkError when attempting to fetch resource.');
        }

        expect(chrome.tabs.get.calledOnce).to.equal(true);
        expect(chrome.tabs.sendMessage.calledOnce).to.equal(true);
    });

    it('fetchTorrent error object from content script', async () => {
        chrome.tabs.get.withArgs(3).yields({});
        chrome.tabs.sendMessage.yields({error: 'NetworkError when attempting to fetch resource.'});

        let message = null;
        try {
            await fetchTorrent('https://example.com/test.torrent', 3);
        } catch (e) {
            message = e.message;
        }

        expect(message).to.equal('NetworkError when attempting to fetch resource.');
    });

    it('fetchTorrent no response from content script', async () => {
        chrome.tabs.get.withArgs(3).yields({});
        chrome.tabs.sendMessage.yields(undefined);
        chrome.i18n.getMessage.returns('Failed to fetch torrent.');

        let rejected = false;
        try {
            await fetchTorrent('https://example.com/test.torrent', 3);
        } catch (e) {
            rejected = true;
        }

        expect(rejected).to.equal(true);
    });

    it('fetchTorrent Not found', async () => {
        chrome.tabs.get.withArgs(3).yields({});
        chrome.tabs.sendMessage.yields({
            ok: false,
            status: 404,
            statusText: 'Not found',
            content: await getTestHtml(),
        });
        chrome.i18n.getMessage.withArgs('torrentFetchError', '404: Not found').returns('Failed to fetch torrent. (404: Not found)');

        try {
            await fetchTorrent('https://example.com/test.torrent', 3);
        } catch (e) {
            expect(e.message).to.equal('Failed to fetch torrent. (404: Not found)');
        }

        expect(chrome.tabs.get.calledOnce).to.equal(true);
        expect(chrome.tabs.sendMessage.calledOnce).to.equal(true);
        expect(chrome.i18n.getMessage.calledOnce).to.equal(true);
    });

    it('fetchTorrent Invalid mime type', async () => {
        chrome.tabs.get.withArgs(3).yields({});
        chrome.tabs.sendMessage.yields({
            ok: true,
            status: 200,
            statusText: 'OK',
            content: await getTestHtml(),
        });
        chrome.i18n.getMessage.withArgs('torrentParseError', 'Unknown type: text/html').returns('Failed to read torrent. (Unknown type: text/html)');

        try {
            await fetchTorrent('https://example.com/test.torrent', 3);
        } catch (e) {
            expect(e.message).to.equal('Failed to read torrent. (Unknown type: text/html)');
        }

        expect(chrome.tabs.get.calledOnce).to.equal(true);
        expect(chrome.tabs.sendMessage.calledOnce).to.equal(true);
        expect(chrome.i18n.getMessage.calledOnce).to.equal(true);
    });
    it('fetchTorrent No response', async () => {
        chrome.tabs.get.withArgs(3).yields({});
        chrome.tabs.sendMessage.yields(undefined);
        chrome.i18n.getMessage.withArgs('torrentFetchError', 'No response from page (reload the tab)').returns('Failed to fetch torrent. (No response)');

        let error;
        try {
            await fetchTorrent('https://example.com/test.torrent', 3);
        } catch (e) {
            error = e;
        }

        expect(error.message).to.equal('Failed to fetch torrent. (No response)');
        expect(chrome.tabs.sendMessage.calledOnce).to.equal(true);
    });
    it('fetchTorrent rejects instead of hanging on a malformed response', async () => {
        chrome.tabs.get.withArgs(3).yields({});
        chrome.tabs.sendMessage.yields({ok: true, status: 200, statusText: 'OK'});

        let error;
        try {
            await fetchTorrent('https://example.com/test.torrent', 3);
        } catch (e) {
            error = e;
        }

        expect(error).to.be.instanceOf(Error);
    });

    describe('notification', () => {
        let clock;

        beforeEach(() => {
            clock = sinon.useFakeTimers();
            chrome.runtime.getURL.returns('icon.png');
        });

        afterEach(() => {
            flushNotifications();
            clock.restore();
        });

        it('shows a single notification unchanged', () => {
            notification('Torrent added A');
            expect(chrome.notifications.create.called).to.equal(false);

            clock.tick(1500);

            expect(chrome.notifications.create.calledOnce).to.equal(true);
            const [opts] = chrome.notifications.create.firstCall.args;
            expect(opts.title).to.equal('Torrent Control');
            expect(opts.message).to.equal('Torrent added A');
        });

        it('combines notifications fired in quick succession', () => {
            notification('Torrent added A');
            clock.tick(1000);
            notification('❌ Failed');
            clock.tick(1000);
            notification('Torrent added B');
            clock.tick(1500);

            expect(chrome.notifications.create.calledOnce).to.equal(true);
            const [opts] = chrome.notifications.create.firstCall.args;
            expect(opts.title).to.equal('Torrent Control (3)');
            expect(opts.message).to.equal('❌ Failed\nTorrent added A\nTorrent added B');
        });

        it('shows separate notifications when far apart', () => {
            notification('Torrent added A');
            clock.tick(1500);
            notification('Torrent added B');
            clock.tick(1500);

            expect(chrome.notifications.create.calledTwice).to.equal(true);
        });
    });
});
