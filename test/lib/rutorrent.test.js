import sinon from 'sinon';
import {getTestTorrent} from '../helpers.js';
import ruTorrentApi from '../../src/lib/rutorrent.js';
import JSDOM from "jsdom";

describe('ruTorrentApi', () => {
    /** @type {ruTorrentApi} */
    let instance;

    before(() => {
        instance = new ruTorrentApi({
            username: 'testuser',
            password: 'testpassw0rd',
            hostname: 'https://example.com:1234/',
            clientOptions: {
                authType: 'httpAuth',
                fast_resume: false,
            },
        });
    });

    it('Login', async () => {
        await instance.logIn();

        expect(chrome.webRequest.onAuthRequired.addListener.calledOnce).to.equal(true);
        expect(chrome.webRequest.onCompleted.addListener.calledOnce).to.equal(true);
        expect(chrome.webRequest.onErrorOccurred.addListener.calledOnce).to.equal(true);
    });

    it('Login re-supplies credentials across redirects', async () => {
        const authInstance = new ruTorrentApi({
            username: 'testuser',
            password: 'testpassw0rd',
            hostname: 'https://example.com:1234/',
            clientOptions: {
                authType: 'httpAuth',
                fast_resume: false,
            },
        });

        await authInstance.logIn();

        const onAuthRequired = chrome.webRequest.onAuthRequired.addListener.firstCall.args[0];

        // Simulated first 401 challenge for a POST.
        const first = onAuthRequired({ requestId: '42' });
        expect(first.authCredentials.username).to.equal('testuser');

        // ruTorrent v4 issues a 302 redirect after a successful POST; the
        // browser follows the redirect with the same requestId and the server
        // challenges again. We must keep supplying credentials.
        const second = onAuthRequired({ requestId: '42' });
        expect(second.authCredentials.username).to.equal('testuser');

        // Cap retries to avoid an infinite loop when the credentials are wrong.
        const third = onAuthRequired({ requestId: '42' });
        expect(third).to.be.undefined;
    });

    it('Login sends Basic credentials up front', async () => {
        chrome.webRequest.onBeforeSendHeaders.addListener.resetHistory();

        const authInstance = new ruTorrentApi({
            username: 'testuser',
            password: 'pässw0rd',
            hostname: 'https://example.com:1234/',
            clientOptions: {
                authType: 'httpAuth',
            },
        });

        await authInstance.logIn();

        const listener = chrome.webRequest.onBeforeSendHeaders.addListener.firstCall.args[0];
        const expected = 'Basic ' + Buffer.from('testuser:pässw0rd', 'utf8').toString('base64');

        const result = listener({tabId: -1, requestHeaders: [{name: 'Content-Type', value: 'multipart/form-data'}]});
        expect(result.requestHeaders).to.deep.include({name: 'Authorization', value: expected});
        expect(result.requestHeaders).to.deep.include({name: 'Origin', value: 'https://example.com:1234'});

        // Keep an Authorization header the browser already set
        const existing = listener({tabId: -1, requestHeaders: [{name: 'authorization', value: 'Digest abc'}]});
        expect(existing.requestHeaders.filter((h) => h.name.toLowerCase() === 'authorization'))
            .to.deep.equal([{name: 'authorization', value: 'Digest abc'}]);

        // Never touch the user's own tabs
        expect(listener({tabId: 5, requestHeaders: []})).to.deep.equal({});

        authInstance.removeEventListeners();
    });

    it('Login form does not send Basic credentials', async () => {
        chrome.webRequest.onBeforeSendHeaders.addListener.resetHistory();

        const formInstance = new ruTorrentApi({
            username: 'testuser',
            password: 'testpassw0rd',
            hostname: 'https://example.com:1234/',
            clientOptions: {authType: 'loginForm'},
        });

        formInstance._attachCsrfHeaders();

        const listener = chrome.webRequest.onBeforeSendHeaders.addListener.firstCall.args[0];
        const result = listener({tabId: -1, requestHeaders: []});
        expect(result.requestHeaders.some((h) => h.name === 'Authorization')).to.equal(false);

        formInstance.removeEventListeners();
    });

    it('Login form', async () => {
        const authInstance = new ruTorrentApi({
            username: 'testuser',
            password: 'testpassw0rd',
            hostname: 'https://example.com:1234/',
            clientOptions: {
                authType: 'loginForm',
                fast_resume: false,
            },
        });

        const fetchStub= sinon.stub(global, 'fetch');

        fetchStub.onFirstCall().resolves({
            ok: true,
            status: 200,
            text: () => Promise.resolve('<html><body><form method="POST" action="https://example.com:1234/formtarget"><input type="text" name="username" autocomplete="username"><input type="password" name="password" autocomplete="current-password"></form></body></html>'),
        });

        fetchStub.onSecondCall().resolves({
            ok: true,
            status: 200,
            text: () => Promise.resolve('<html></html>'),
        });

        await authInstance.logIn();

        expect(fetchStub.calledTwice).to.be.true;
        expect(fetchStub.firstCall.args[0]).to.equal('https://example.com:1234/');
        expect(fetchStub.firstCall.args[1].method).to.equal('GET');

        expect(fetchStub.secondCall.args[0]).to.equal('https://example.com:1234/formtarget');
        expect(fetchStub.secondCall.args[1].method).to.equal('POST');
        expect(fetchStub.secondCall.args[1].credentials).to.equal('include');
    });

    it('Logout', async () => {
        await instance.logOut();

        expect(chrome.webRequest.onAuthRequired.removeListener.calledOnce).to.equal(true);
        expect(chrome.webRequest.onCompleted.removeListener.calledOnce).to.equal(true);
        expect(chrome.webRequest.onErrorOccurred.removeListener.calledOnce).to.equal(true);
    });

    it('Add torrent', async () => {
        const fetchStub= sinon.stub(global, 'fetch');

        fetchStub.resolves({
            ok: true,
            status: 200,
            headers: new Headers({
                'content-type': 'application/json',
            }),
            json: () => Promise.resolve({
                result: 'Success',
            }),
        });

        const torrentFile = await getTestTorrent();

        await instance.addTorrent(torrentFile, {});

        expect(fetchStub.calledOnce).to.be.true;
        expect(fetchStub.firstCall.args[0]).to.equal('https://example.com:1234/php/addtorrent.php?json=1');
        expect(fetchStub.firstCall.args[1].method).to.equal('POST');
        expect(fetchStub.firstCall.args[1].body).to.deep.equal({
            'torrent_file[]': torrentFile,
        });
    });

    it('Add torrent with options', async () => {
        const fetchStub= sinon.stub(global, 'fetch');

        fetchStub.resolves({
            ok: true,
            status: 200,
            headers: new Headers({
                'content-type': 'application/json',
            }),
            json: () => Promise.resolve({
                result: 'Success',
            }),
        });

        const torrentFile = await getTestTorrent();

        await instance.addTorrent(torrentFile, {
            paused: true,
            path: '/mnt/storage',
            label: 'Test',
            fast_resume: true,
        });

        expect(fetchStub.calledOnce).to.be.true;
        expect(fetchStub.firstCall.args[0]).to.equal('https://example.com:1234/php/addtorrent.php?json=1');
        expect(fetchStub.firstCall.args[1].method).to.equal('POST');
        expect(fetchStub.firstCall.args[1].body).to.deep.equal({
            'torrent_file[]': torrentFile,
            torrents_start_stopped: 'true',
            dir_edit: '/mnt/storage',
            label: 'Test',
            fast_resume: '1',
        });
    });

    it('Add torrent retries with a neutral filename on Failed', async () => {
        const fetchStub = sinon.stub(global, 'fetch');
        const reply = (result) => ({
            ok: true,
            status: 200,
            headers: new Headers({'content-type': 'application/json'}),
            json: () => Promise.resolve({result}),
        });

        fetchStub.onFirstCall().resolves(reply('Failed'));
        fetchStub.onSecondCall().resolves(reply('Success'));

        const torrentFile = await getTestTorrent();

        await instance.addTorrent(torrentFile, {filename: 'あ'.repeat(150) + '.torrent'});

        expect(fetchStub.calledTwice).to.be.true;
    });

    it('Add torrent does not retry without a site filename', async () => {
        const fetchStub = sinon.stub(global, 'fetch');

        fetchStub.resolves({
            ok: true,
            status: 200,
            headers: new Headers({'content-type': 'application/json'}),
            json: () => Promise.resolve({result: 'Failed'}),
        });

        const torrentFile = await getTestTorrent();

        let error;
        try {
            await instance.addTorrent(torrentFile, {});
        } catch (e) {
            error = e;
        }

        expect(error).to.be.instanceOf(Error);
        expect(fetchStub.calledOnce).to.be.true;
    });

    it('Add torrent url', async () => {
        const fetchStub= sinon.stub(global, 'fetch');

        fetchStub.resolves({
            ok: true,
            status: 200,
            headers: new Headers({
                'content-type': 'application/json',
            }),
            json: () => Promise.resolve({
                result: 'Success',
            }),
        });

        await instance.addTorrentUrl('https://example.com/test.torrent', {});

        expect(fetchStub.calledOnce).to.be.true;
        expect(fetchStub.firstCall.args[0]).to.equal('https://example.com:1234/php/addtorrent.php?json=1&url=https%3A%2F%2Fexample.com%2Ftest.torrent');
        expect(fetchStub.firstCall.args[1].method).to.equal('GET');
    });

    it('Add torrent url fail', async () => {
        const fetchStub= sinon.stub(global, 'fetch');

        fetchStub.resolves({
            ok: true,
            status: 200,
        });

        try {
            await instance.addTorrentUrl('https://example.com/not_a_torrent_file', {});
        } catch (e) {
            expect(e).to.be.a('Error');
        }

        expect(fetchStub.calledOnce).to.be.true;
        expect(fetchStub.firstCall.args[0]).to.equal('https://example.com:1234/php/addtorrent.php?json=1&url=https%3A%2F%2Fexample.com%2Fnot_a_torrent_file');
        expect(fetchStub.firstCall.args[1].method).to.equal('GET');
    });

    it('Add torrent url with options', async () => {
        const fetchStub= sinon.stub(global, 'fetch');

        fetchStub.resolves({
            ok: true,
            status: 200,
            headers: new Headers({
                'content-type': 'application/json',
            }),
            json: () => Promise.resolve({
                result: 'Success',
            }),
        });

        await instance.addTorrentUrl('https://example.com/test.torrent', {
            paused: true,
            path: '/mnt/storage',
            label: 'Test',
            sequentialDownload: true,
            firstLastPiecePrio: true,
        });

        expect(fetchStub.calledOnce).to.be.true;
        expect(fetchStub.firstCall.args[0]).to.equal('https://example.com:1234/php/addtorrent.php?json=1&url=https%3A%2F%2Fexample.com%2Ftest.torrent&torrents_start_stopped=true&dir_edit=%2Fmnt%2Fstorage&label=Test');
        expect(fetchStub.firstCall.args[1].method).to.equal('GET');
    });

    it('Add RSS feed', async () => {
        const fetchStub= sinon.stub(global, 'fetch');

        fetchStub.resolves({
            ok: true,
            status: 200,
            headers: new Headers({
                'content-type': 'application/json',
            }),
            json: () => Promise.resolve({
                errors: [],
            }),
        });

        await instance.addRssFeed('https://example.com/rss');

        expect(fetchStub.calledOnce).to.be.true;
        expect(fetchStub.firstCall.args[0]).to.equal('https://example.com:1234/plugins/rss/action.php');
        expect(fetchStub.firstCall.args[1].method).to.equal('POST');
        expect(fetchStub.firstCall.args[1].body).to.deep.equal({
            url: 'https://example.com/rss',
            label: '',
            mode: 'add',
        });
    });
});
