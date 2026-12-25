const {chromium} = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const photo = key => ({type: "photo", media_url_https: "https://pbs.twimg.com/media/" + key + ".jpg"});
const clip = {
    type: "video", media_url_https: "https://pbs.twimg.com/ext_tw_video_thumb/4/pu/img/video.jpg",
    video_info: {duration_millis: 8000}
};
const video = {...clip, video_info: {variants: [
    {content_type: "video/mp4", bitrate: 256, url: "https://video.twimg.com/a.mp4"},
    {content_type: "video/mp4", bitrate: 768, url: "https://video.twimg.com/b.mp4"}
]}};
const post = (id, ...items) => ({
    rest_id: id, core: {user_results: {result: {core: {screen_name: "example"}}}},
    media_entities2: items
});
const timeline = [post("101", photo("abc"), photo("def")), post("102", clip),
    post("103", photo("single")), post("104", photo("old")), post("105", photo("later")),
    {rest_id: "999", core: {user_results: {result: {legacy: {screen_name: "other"}}}},
        legacy: {extended_entities: {media: [photo("quote")]}}}];
const img = key => '<img width="120" height="120" src="https://pbs.twimg.com/media/' + key + '?format=jpg&name=small">';
const html = `<!doctype html><html lang="zh-CN"><style>
main {height:320px; overflow:auto} main > div,li {position:relative; width:120px;height:120px}
a {display:block} .cover {position:absolute;inset:0;z-index:10}
</style><body><main>
<div><a href="/example/status/101/photo/1"><div>${img("abc")}</div></a></div>
<div id="video"><img width="120" height="120" src="${clip.media_url_https}"></div>
<div id="sibling">${img("single")}<a class="cover" href="/example/status/103/photo/1"></a></div>
<li role="listitem"><a href="/example/status/104"></a></li>
<div data-href="/example/status/101">${img("abc")}</div>
<aside><a href="/example/status/666/photo/1">${img("x")}</a></aside>
<div><a href="https://elsewhere.test/example/status/888/photo/1">${img("abc")}</a></div>
</main></body></html>`;

(async () => {
    const browser = await chromium.launch({channel: "chrome", headless: true});
    try {
        const page = await browser.newPage();
        const errors = [], queries = [];
        page.on("pageerror", error => errors.push(error.message));
        await page.route("**/*", route => {
            const u = new URL(route.request().url());
            if (route.request().isNavigationRequest()) return route.fulfill({contentType: "text/html", body: html});
            if (u.pathname.endsWith("/UserMediaTimeline"))
                return route.fulfill({json: {data: {items: timeline}}});
            if (u.pathname.endsWith("/TweetResultByRestId")) {
                const {restId} = JSON.parse(u.searchParams.get("variables"));
                queries.push(restId);
                return route.fulfill({json: {data: {tweet_result_by_rest_id: {result: {
                    tweet: post(restId, photo("mix"), video)
                }}}}});
            }
            return route.abort();
        });
        const source = fs.readFileSync(path.join(__dirname, "../script.js"), "utf8");
        await page.addInitScript({content: `
            window.files = [];
            window.store = {download_history:["104"]};
            window.GM_registerMenuCommand = () => {};
            window.GM_getValue = (key, fallback) => structuredClone(store[key] ?? fallback);
            window.GM_setValue = (key, value) => store[key] = structuredClone(value);
            window.GM_download = ({url, name, onload, onerror}) => {
                files.push({url, name});
                if (window.fail && url.endsWith(".mp4")) onerror({error:"failure"});
                else onload();
            };
            window.confirm = message => {window.message = message; return true;};
        ` + source + "\nwindow.tmd = TMD;"});
        await page.goto("https://x.com/example/media");
        await page.evaluate(async () => {
            await fetch("/graphql/query/UserMediaTimeline");
            const root = document.querySelector("main");
            root.onscroll = () => {
                if (root.scrollTop > 100 && !root.querySelector("#late"))
                    root.insertAdjacentHTML("beforeend", '<div id="late"><a href="/example/status/105/photo/1"></a></div>');
            };
        });
        await page.waitForSelector("#video .tmd-media");
        assert.equal(await page.locator(".tmd-media").count(), 5);
        assert.deepEqual(await page.evaluate(() => tmd.getMediaStatusIds(document.querySelector("main")).sort()),
            ["101", "102", "103", "104"]);
        await page.locator(".tmd-media").first().click();
        assert.equal(new URL(page.url()).pathname, "/example/media");
        assert.equal(await page.locator('.tmd-media.completed[data-status-id="101"]').count(), 2);
        assert.deepEqual(await page.evaluate(() => files.map(f => f.url)),
            [photo("abc").media_url_https + ":orig", photo("def").media_url_https + ":orig"]);
        assert.deepEqual(queries, []);
        await page.evaluate(() => { window.fail = true; });
        await page.locator("#video .tmd-media").click();
        await page.waitForSelector("#video .failed");
        assert.deepEqual(await page.evaluate(() => store.download_history), ["104", "101"]);
        assert.equal(await page.evaluate(() => files.at(-1).url), "https://video.twimg.com/b.mp4");
        assert.deepEqual(queries, ["102"]);
        await page.evaluate(() => { window.fail = false; files.length = 0; tmd.sleep = () => new Promise(requestAnimationFrame); });
        await page.locator(".tmd-download-all").click();
        await page.waitForFunction(() => document.querySelector("output").textContent.includes("已完成"));
        assert.deepEqual(await page.evaluate(() => store.download_history.slice().sort()), ["101","102","103","104","105"]);
        assert.equal(await page.evaluate(() => files.length), 4);
        assert.match(await page.evaluate(() => window.message), /3 条/);
        assert.equal(await page.locator("main").evaluate(n => n.scrollTop), 0);
        await page.evaluate(() => document.querySelector("#sibling a").href = "/example/status/106/photo/1");
        await page.waitForSelector('#sibling [data-status-id="106"]');
        assert.equal(await page.locator("#sibling .tmd-media").count(), 1);
        await page.evaluate(() => {
            const batch = document.querySelector(".tmd-download-all");
            batch.click();
            batch.click();
        });
        await page.waitForFunction(() => document.querySelector("output").textContent.includes("已停止"));
        assert.equal(await page.evaluate(() => files.length), 4);
        await page.evaluate(() => {
            document.querySelector(".tmd-download-all").click();
            history.pushState({}, "", "/example/media?filter=videos");
        });
        await page.waitForSelector('.tmd-download-all-container[data-path="/example/media?filter=videos"]');
        assert.equal(await page.locator(".tmd-download-all").count(), 1);
        assert.equal(await page.evaluate(() => files.length), 4);
        await page.evaluate(() => history.pushState({}, "", "/example"));
        await page.waitForSelector(".tmd-download-all", {state:"detached"});
        assert.equal(await page.locator(".tmd-media").count(), 0);
        await page.locator("main").evaluate((main, markup) => main.innerHTML = markup, `
            <div data-testid="tweet" data-href="/example/status/101">
            <div data-slot="embedded-tweet-frame"><a href="/other/status/999/photo/1">${img("x")}</a></div>
            <div>${img("abc")}<a href="/example/status/101/photo/1" class="cover"></a></div>
            <div>${img("def")}<a href="/example/status/101/photo/2" class="cover"></a></div>
            <div><button data-engagement-action="share"></button></div></div>`);
        await page.waitForSelector(".tmd-post");
        assert.equal(await page.locator(".tmd-post").getAttribute("data-status-id"), "101");
        assert.equal(await page.locator(".tmd-quote").getAttribute("data-status-id"), "999");
        await page.locator(".tmd-quote").click();
        assert.equal(await page.evaluate(() => files.at(-1).url), photo("quote").media_url_https + ":orig");
        assert.equal(await page.locator(".tmd-img").count(), 2);
        await page.locator(".tmd-img").last().click();
        assert.equal(await page.evaluate(() => files.at(-1).url), photo("def").media_url_https + ":orig");
        await page.locator(".tmd-post").click();
        assert.deepEqual(await page.evaluate(() => files.slice(-2).map(f => f.url)),
            [photo("abc").media_url_https + ":orig", photo("def").media_url_https + ":orig"]);
        assert.deepEqual(errors, []);
        console.log("PASS media tiles, Relay details, history, partial failure, scrolling, stop, SPA navigation, quotes, gallery");
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
