// ==UserScript==
// @name               Twitter/X Media Downloader
// @name:zh            Twitter 媒体下载
// @description        Download videos/pictures with one click | Automatically package them into a ZIP file for batch download
// @description:zh     一键下载视频/图片,支持批量下载时自动打包为一个ZIP文件下载.支持新版API接口

// @author             goemon2017,天音,Tiande,人民的勤务员,leisurefire
// @namespace          https://github.com/leisurefire/TwitterMediaDownloader
// @supportURL         https://github.com/leisurefire/TwitterMediaDownloader/issues
// @homepageURL        https://github.com/leisurefire/TwitterMediaDownloader
// @homepage           https://github.com/leisurefire/TwitterMediaDownloader
// @license            MIT
// @icon               https://raw.githubusercontent.com/ChinaGodMan/UserScriptsHistory/main/scriptsIcon/x.svg
// @grant              GM_registerMenuCommand
// @grant              GM_setValue
// @grant              GM_getValue
// @connect            cdn.syndication.twimg.com
// @grant              GM_xmlhttpRequest
// @grant              GM_download
// @match              https://x.com/*
// @match              https://twitter.com/*
// @version            2026.11.30.001
// @downloadURL https://raw.githubusercontent.com/leisurefire/TwitterMediaDownloader/refs/heads/main/script.js
// @updateURL https://raw.githubusercontent.com/leisurefire/TwitterMediaDownloader/refs/heads/main/script.js
// ==/UserScript==

//! 修复代码来自:goemon2017:https://greasyfork.org/scripts/423001/discussions/296626#comment-589742

/* jshint esversion: 8 */
const filename =
    "twitter_{user-name}(@{user-id})_{date-time}_{status-id}_{file-type}";
const TMD = (function () {
    let lang, host, history, show_sensitive;
    const cardSelector = 'article, li[role="listitem"], [data-testid="mediaGridItem"]';
    return {
        init: async function () {
            const locale = (document.documentElement.lang || navigator.language).toLowerCase();
            const languageKey = /^zh-(?:hant|tw|hk|mo)(?:-|$)/.test(locale)
                ? "zh-Hant" : locale.split("-")[0];
            lang = this.language[languageKey] || this.language.en;
            GM_registerMenuCommand(
                lang.settings,
                this.settings
            );
            GM_registerMenuCommand("Export History (Markdown)", async () =>
                this.exportHistory()
            );
            host = location.hostname;
            history = this.storage_obsolete();
            if (history.length) {
                await this.storage(history);
                history = await this.storage();
                this.storage_obsolete(true);
            } else history = await this.storage();
            show_sensitive = GM_getValue("show_sensitive", false);
            const syncTheme = () => {
                const rgb = getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g);
                const dark = rgb && Number(rgb[3] ?? 1) > 0 && Number(rgb[0]) < 100;
                document.documentElement.dataset.tmdTheme = dark ? "dark" : "light";
            };
            syncTheme();
            new MutationObserver(syncTheme).observe(document.body, {
                attributes: true, attributeFilter: ["style", "class"]
            });
            document.head.insertAdjacentHTML(
                "beforeend",
                "<style>" + this.css + (show_sensitive ? this.css_ss : "") + "</style>"
            );
            const pending = new Set();
            let frame;
            const observer = new MutationObserver((records) => {
                for (const record of records) {
                    if (record.target.closest?.(".tmd-down, .tmd-download-all-container")) continue;
                    const owner = record.target.closest?.(cardSelector);
                    if (owner) pending.add(owner);
                    record.addedNodes.forEach(node => pending.add(node));
                }
                if (!frame && pending.size) frame = requestAnimationFrame(() => {
                    frame = 0;
                    this.addMediaPageButton();
                    const cards = new Set();
                    for (const node of pending) {
                        if (!node.isConnected || !node.closest) continue;
                        const owner = node.closest(cardSelector);
                        if (owner) cards.add(owner);
                        if (node.matches(cardSelector) || !owner)
                            node.querySelectorAll(cardSelector).forEach(card => cards.add(card));
                    }
                    pending.clear();
                    cards.forEach(card => this.detect(card));
                });
            });
            observer.observe(document.body, {childList: true, subtree: true, attributes: true,
                attributeFilter: ["href", "data-engagement-action", "poster", "src", "role"]});
            this.addMediaPageButton();
            document.querySelectorAll(cardSelector).forEach(card => this.detect(card));
        },
        exportHistory: async function () {
            try {
                const history = await GM_getValue("download_history", []);
                if (!history || !Array.isArray(history) || history.length === 0) {
                    return;
                }
                const markdownContent =
                    "# Twitter/X Media Downloader history\n\n" +
                    (
                        await Promise.all(history.map((id) => this.generateMarkdown(id)))
                    ).join("\n");
                const blob = new Blob([markdownContent], {
                    type: "text/markdown;charset=utf-8",
                });
                const link = document.createElement("a");
                link.href = URL.createObjectURL(blob);
                link.download = `twitter_download_history_(${history.length}).md`;
                document.body.appendChild(link);
                link.click();
                document.body.removeChild(link);
                URL.revokeObjectURL(link.href);
            } catch (error) {
                console.error(
                    "An error occurred while exporting Markdown history:",
                    error
                );
                alert(
                    "An error occurred while exporting Markdown history, please check the console for details."
                );
            }
        },
        generateMarkdown: async function (tweet_id, fetch = true) {
            if (!fetch)
                return `[Tweet] - ${tweet_id} (https://x.com/i/web/status/${tweet_id})`;
            let json = await this.fetchJson(tweet_id);
            let tweet =
                json.quoted_status_result?.result?.legacy?.media ||
                json.quoted_status_result?.result?.legacy ||
                json.legacy;
            let user = json.core.user_results.result.legacy;
            let user_name = user.name.replace(
                /([\\/|*?:"\u200b-\u200d\u2060\ufeff]|🔞)/g,
                (v) => invalid_chars[v]
            );
            let full_text = tweet.full_text
                .split("\n")
                .join(" ")
                .replace(/\s*https:\/\/t\.co\/\w+/g, "")
                .replace(
                    /[\\/|<>*?:"\u200b-\u200d\u2060\ufeff]/g,
                    (v) => invalid_chars[v]
                );
            return `[${user_name} (@${user.screen_name})](https://x.com/i/web/status/${tweet_id})\n>  ${full_text}\n`;
        },
        detect: function (node) {
            if (node.matches("article")) this.addButtonTo(node);
            else if (/^\/[^/]+\/media\/?$/.test(location.pathname) && !node.closest("article") && !node.querySelector(cardSelector)) {
                const link = node.querySelector('a[href*="/status/"]');
                this.bindButton(node, this.statusId(link), "tmd-media");
            }
        },
        statusId: function (link) {
            if (!link || link.origin !== location.origin) return;
            return link.pathname.match(/^\/(?:[^/]+|i\/web)\/status\/(\d+)(?:\/|$)/)?.[1];
        },
        articleId: function (article) {
            const links = [...article.querySelectorAll('a[href*="/status/"]')]
                .filter(link => link.closest("article") === article && this.statusId(link));
            const permalink = links.find(link => link.querySelector("time")) ||
                links.find(link => /\/status\/\d+\/?$/.test(link.pathname)) || links[0];
            return this.statusId(permalink);
        },
        addMediaPageButton: function () {
            let match = location.pathname.match(/^\/([^/]+)\/media\/?$/);
            let existing = document.querySelector(".tmd-download-all-container");
            if (!match) {
                if (existing) existing.remove();
                return;
            }
            if (existing) {
                if (existing.dataset.path === location.pathname) return;
                existing.remove();
            }
            const item = document.createElement("aside");
            item.className = "tmd-download-all-container";
            item.dataset.path = location.pathname;
            const progress = document.createElement("output");
            progress.setAttribute("aria-live", "polite");
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "tmd-download-all";
            btn.textContent = lang.batch;
            item.append(progress, btn);
            document.body.append(item);
            let controller;
            btn.onclick = async () => {
                if (controller) {
                    controller.abort();
                    btn.disabled = true;
                    return;
                }
                controller = new AbortController();
                btn.textContent = lang.stop;
                const active = () => !controller.signal.aborted && item.isConnected &&
                    item.dataset.path === location.pathname;
                try {
                    await this.downloadAllMedia(active, progress);
                } catch (error) {
                    progress.textContent = lang.download_all_failed.replace("{error}", error.message);
                } finally {
                    if (!active() && item.isConnected) progress.textContent += " · " + lang.stopped;
                    btn.disabled = false;
                    btn.textContent = lang.batch;
                    controller = null;
                }
            };
        },
        downloadAllMedia: async function (active, progress) {
            const seen = new Set();
            const path = location.pathname;
            const root = () => document.querySelector('[data-testid="primaryColumn"]') ||
                document.querySelector('main, [role="main"]');
            const firstCard = root()?.querySelector(cardSelector);
            let scroller = firstCard?.parentElement || root();
            while (scroller && !(scroller.scrollHeight > scroller.clientHeight &&
                /auto|scroll/.test(getComputedStyle(scroller).overflowY))) {
                scroller = scroller.parentElement;
            }
            scroller ||= document.scrollingElement;
            const start = scroller.scrollTop;
            let quiet = 0;
            let busy = 0;
            try {
                scroller.scrollTop = 0;
                await this.sleep(600);
                while (active() && quiet < 8) {
                    const column = root();
                    const before = seen.size;
                    if (column) this.getMediaStatusIds(column).forEach(id => seen.add(id));
                    progress.textContent = lang.collecting + " · " + seen.size;
                    const bottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
                    const loading = !column || column.querySelector('[role="progressbar"], [aria-busy="true"]');
                    if (column?.querySelector('[data-testid="retry"]')) throw new Error(lang.stalled);
                    busy = bottom && loading && seen.size === before ? busy + 1 : 0;
                    if (busy >= 40) throw new Error(lang.stalled);
                    quiet = bottom && !loading && seen.size === before ? quiet + 1 : 0;
                    scroller.scrollTop += Math.max(1, Math.floor(scroller.clientHeight * 0.75));
                    await this.sleep(bottom ? 750 : 350);
                }
            } finally {
                if (location.pathname === path) scroller.scrollTop = start;
            }
            if (!active()) return;
            const saved = new Set(GM_getValue("download_history", history));
            const pending = [...seen].filter(id => !saved.has(id));
            if (!pending.length) {
                progress.textContent = seen.size ? lang.nothing : lang.no_media;
                return;
            }
            if (!confirm(lang.confirmPosts.replace("{count}", pending.length))) {
                progress.textContent = "";
                return;
            }
            const remember = GM_getValue("save_history", true);
            let files = 0, failures = 0;
            for (const [i, id] of pending.entries()) {
                if (!active()) break;
                progress.textContent = lang.download + " · " + (i + 1) + "/" + pending.length;
                try {
                    if (saved.has(id) || history.includes(id)) continue;
                    const tasks = await this.createDownloadTasks(id);
                    if (!active()) break;
                    if (!tasks.length) { failures++; continue; }
                    const owner = tasks[0].statusId;
                    if (saved.has(owner) || history.includes(owner)) continue;
                    const result = await this.downloader.add(tasks, null, remember, false, id);
                    files += result.completed;
                    if (result.failed) failures++;
                    else saved.add(owner);
                } catch (error) {
                    failures++;
                    console.warn("TMD batch", id, error);
                    if (error.status === 429) throw error;
                }
            }
            progress.textContent = lang.download_all_done.replace("{count}", files);
            if (failures) progress.textContent += " · " + lang.failures + " " + failures;
        },
        getMediaStatusIds: function (root) {
            const ids = new Set();
            root.querySelectorAll(cardSelector + ', a[href*="/photo/"], a[href*="/video/"]').forEach((item) => {
                let id;
                if (item.matches("article")) id = this.articleId(item);
                else if (!item.closest("article")) id = this.statusId(
                    item.matches("a") ? item : item.querySelector('a[href*="/status/"]'));
                if (id) ids.add(id);
            });
            return [...ids];
        },
        createDownloadTasks: async function (status_id, index) {
            let out = (await GM_getValue("filename", filename)).split("\n").join("");
            let json;
            try {
                json = await this.fetchJson(status_id);
            } catch (error) {
                if (error.status === 429) throw error;
                json = await this.fetchPublicMedia(status_id);
            }
            let quoted = json.quoted_status_result?.result;
            quoted = quoted?.tweet || quoted;
            let originalMedia = json.legacy?.extended_entities?.media || json.legacy?.media;
            let quotedMedia = quoted?.legacy?.extended_entities?.media || quoted?.legacy?.media;
            let source = Array.isArray(originalMedia) ? json :
                Array.isArray(quotedMedia) ? quoted : json;
            let tweet = source?.legacy;
            let userResult = source?.core?.user_results?.result;
            let user = userResult && { ...userResult.legacy, ...userResult.core };
            if (!tweet || !user) throw new Error("Tweet data is unavailable");
            let invalidChars = {
                "\\": "＼", "/": "／", "|": "｜", "<": "＜", ">": "＞",
                ":": "：", "*": "＊", "?": "？", '"': "＂", "\u200b": "",
                "\u200c": "", "\u200d": "", "\u2060": "", "\ufeff": "", "🔞": ""
            };
            let invalid = /[\\/|<>*?:"\u200b-\u200d\u2060\ufeff]/g;
            let replaceInvalid = (value) => String(value ?? "")
                .replace(invalid, (char) => invalidChars[char]);
            let datetime = out.match(/\{date-time(-local)?:[^{}]+\}/)
                ? replaceInvalid(out.match(/\{date-time(?:-local)?:([^{}]+)\}/)[1])
                : "YYYYMMDD-hhmmss";
            let medias = tweet.extended_entities?.media || tweet.media;
            if (!Array.isArray(medias)) return [];
            if (index) medias = medias[index - 1] ? [medias[index - 1]] : [];
            return medias.map((media, i) => {
                let url = media.type === "photo" ? (media.media_url_https && media.media_url_https + ":orig") :
                    (media.video_info?.variants || []).filter((v) => v.content_type === "video/mp4")
                        .sort((a, b) => b.bitrate - a.bitrate)[0]?.url;
                if (!url) throw new Error("Media URL unavailable");
                let file = url.split("/").pop().split(/[:?]/).shift();
                let info = {
                    "status-id": source.rest_id || tweet.id_str || status_id, "user-name": replaceInvalid(user.name).replace(/🔞/g, ""),
                    "user-id": user.screen_name, "date-time": this.formatDate(tweet.created_at, datetime),
                    "date-time-local": this.formatDate(tweet.created_at, datetime, true),
                    "full-text": replaceInvalid((tweet.full_text || "").split("\n").join(" ")
                        .replace(/\s*https:\/\/t\.co\/\w+/g, "")),
                    "file-name": file.split(".").shift(), "file-ext": file.split(".").pop(),
                    "file-type": media.type.replace("animated_", "")
                };
                let name = (out.replace(/\.?\{file-ext\}/, "") +
                    ((medias.length > 1 || index) && !out.match("{file-name}")
                        ? "-" + (index ? index - 1 : i) : "") + ".{file-ext}")
                    .replace(/\{([^{}:]+)(:[^{}]+)?\}/g, (m, key) => info[key]);
                return { url, name, statusId: source.rest_id || tweet.id_str || status_id };
            }).filter(Boolean);
        },
        sleep: function (ms) { return new Promise((resolve) => setTimeout(resolve, ms)); },
        addButtonTo: function (article) {
            const own = selector => [...article.querySelectorAll(selector)].filter(
                node => node.closest("article") === article);
            const id = this.articleId(article);
            const media = own('video, img[src*="pbs.twimg.com/media/"], a[href*="/photo/"], [data-testid="tweetPhoto"], [data-testid="playButton"], a[href="/settings/content_you_see"], .media-image-container, .media-preview-container');
            const action = own('[data-engagement-action="reply"], [data-engagement-action="share"]')[0];
            const group = action?.closest('[role="group"]') || action?.parentElement ||
                own('[role="group"], ul.tweet-actions, ul.tweet-detail-actions').pop();
            if (group) this.bindButton(group, media.length ? id : null, "tmd-post");
            const photos = own('a[href*="/photo/"]');
            for (const photo of photos) {
                const index = photo.pathname.match(/\/photo\/(\d+)\/?$/)?.[1];
                const owner = photo.parentElement.querySelectorAll('a[href*="/photo/"]').length === 1 ? photo.parentElement : photo;
                this.bindButton(owner, photos.length > 1 && index ? this.statusId(photo) : null, "tmd-img", index);
            }
            if (show_sensitive) own('div[aria-labelledby] div[role="button"][tabindex="0"]:not([data-testid]) > div[dir] > span > span')[0]?.click();
        },
        bindButton: function (container, id, kind, index) {
            const existing = container.querySelector(":scope > ." + kind);
            if (existing && id && existing.dataset.statusId === id &&
                existing.dataset.index === (index || "")) return;
            existing?.remove();
            if (!id) return;
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "tmd-down " + kind;
            btn.dataset.statusId = id;
            btn.dataset.index = index || "";
            btn.innerHTML = '<div><div><svg viewBox="0 0 24 24" width="18" height="18">' +
                this.svg + "</svg></div></div>";
            const saved = history.includes(id);
            this.status(btn, saved ? "completed" : "download", saved ? lang.completed : lang.download);
            btn.onclick = event => {
                event.preventDefault();
                event.stopPropagation();
                this.click(btn, id, history.includes(id), index);
            };
            container.append(btn);
        },
        click: async function (btn, status_id, is_exist, index) {
            if (btn.classList.contains("loading")) return;
            this.status(btn, "loading");
            try {
                let tasks = await this.createDownloadTasks(status_id, index);
                if (!tasks.length) {
                    this.status(btn, "failed", "MEDIA_NOT_FOUND");
                    return;
                }
                let saveHistory = await GM_getValue("save_history", true);
                await this.downloader.add(tasks, btn, saveHistory && !index, is_exist, status_id);
            } catch (error) {
                console.error("TMD download failed", status_id, error);
                this.status(btn, "failed", error?.message || "MEDIA_NOT_FOUND");
            }
        },
        downloader: (function () {
            let tasks = [],
                thread = 0,
                failed = 0,
                notifier,
                has_failed = false;
            return {
                add: function (taskList, btn, save_history, is_exist, status_id) {
                    tasks.push(...taskList);
                    let completedCount = 0;
                    let failedCount = 0;

                    return new Promise((resolve) => {
                        let finish = () => {
                            const ownerId = taskList[0]?.statusId || status_id;
                            if (completedCount + failedCount !== taskList.length) return;
                            if (!failedCount) {
                                if (btn) this.status(btn, "completed", lang.completed);
                                if (taskList.length && save_history && !history.includes(ownerId)) {
                                    history.push(ownerId);
                                    this.storage(ownerId);
                                }
                            }
                            resolve({ completed: completedCount, failed: failedCount });
                        };

                        if (!taskList.length) {
                            finish();
                            return;
                        }

                        taskList.forEach((task) => {
                            thread++;
                            this.update();
                            let settled = false;

                            let settle = (succeeded, result) => {
                                if (settled) return;
                                settled = true;
                                thread--;
                                tasks = tasks.filter((queued) => queued !== task);
                                if (succeeded) completedCount++;
                                else {
                                    failed++;
                                    failedCount++;
                                    if (btn) this.status(
                                        btn,
                                        "failed",
                                        result?.details?.current || result?.error || "DOWNLOAD_FAILED"
                                    );
                                }
                                this.update();
                                finish();
                            };

                            try {
                                GM_download({
                                    url: task.url,
                                    name: task.name,
                                    onload: () => settle(true),
                                    onerror: (result) => settle(false, result),
                                    ontimeout: () => settle(false, { error: "DOWNLOAD_TIMEOUT" }),
                                });
                            } catch (error) {
                                settle(false, error);
                            }
                        });
                    });
                },
                status: function (btn, css, title, style) {
                    if (css) {
                        btn.classList.remove("download", "completed", "loading", "failed");
                        btn.classList.add(css);
                    }
                    if (title) btn.title = title;
                    if (style) btn.style.cssText = style;
                },
                storage: async function (value) {
                    let data = GM_getValue("download_history", []);
                    let data_length = data.length;
                    if (value) {
                        if (Array.isArray(value)) data = data.concat(value);
                        else if (data.indexOf(value) < 0) data.push(value);
                    } else return data;
                    if (data.length > data_length) GM_setValue("download_history", data);
                },
                update: function () {
                    if (!notifier) {
                        notifier = document.createElement("div");
                        notifier.title = "Twitter Media Downloader";
                        notifier.classList.add("tmd-notifier");
                        notifier.innerHTML = "<label>0</label>|<label>0</label>";
                        document.body.appendChild(notifier);
                    }
                    if (failed > 0 && !has_failed) {
                        has_failed = true;
                        notifier.innerHTML += "|";
                        let clear = document.createElement("label");
                        notifier.appendChild(clear);
                        clear.onclick = () => {
                            notifier.innerHTML = "<label>0</label>|<label>0</label>";
                            failed = 0;
                            has_failed = false;
                            this.update();
                        };
                    }
                    notifier.firstChild.innerText = thread;
                    notifier.firstChild.nextElementSibling.innerText =
                        tasks.length - thread;
                    if (failed > 0) notifier.lastChild.innerText = failed;
                    if (thread > 0 || tasks.length > 0 || failed > 0)
                        notifier.classList.add("running");
                    else notifier.classList.remove("running");
                },
            };
        })(),
        status: function (btn, css, title, style) {
            if (css) {
                btn.classList.remove("download", "completed", "loading", "failed");
                btn.classList.add(css);
            }
            if (title) btn.title = title;
            if (style) btn.style.cssText = style;
        },
        settings: async function () {
            const $element = (parent, tag, style, content, css) => {
                let el = document.createElement(tag);
                if (style) el.style.cssText = style;
                if (typeof content !== "undefined") {
                    if (tag == "input") {
                        if (content == "checkbox") el.type = content;
                        else el.value = content;
                    } else el.innerHTML = content;
                }
                if (css) css.split(" ").forEach((c) => el.classList.add(c));
                parent.appendChild(el);
                return el;
            };
            let wapper = $element(
                document.body,
                "div",
                "position: fixed; left: 0px; top: 0px; width: 100%; height: 100%; background-color: #0009; z-index: 10;"
            );
            let wapper_close;
            wapper.onmousedown = (e) => {
                wapper_close = e.target == wapper;
            };
            wapper.onmouseup = (e) => {
                if (wapper_close && e.target == wapper) wapper.remove();
            };
            let dialog = $element(
                wapper,
                "div",
                "position: absolute; left: 50%; top: 50%; transform: translateX(-50%) translateY(-50%); width: fit-content; width: -moz-fit-content; background-color: #f3f3f3; border: 1px solid #ccc; border-radius: 10px; color: black;"
            );
            wapper.style.zIndex = "10010";
            dialog.className = "tmd-settings";
            dialog.setAttribute("role", "dialog");
            dialog.setAttribute("aria-label", lang.dialog.title);
            let title = $element(
                dialog,
                "h3",
                "margin: 10px 20px;",
                lang.dialog.title
            );
            let options = $element(
                dialog,
                "div",
                "margin: 10px; border: 1px solid #ccc; border-radius: 5px;"
            );
            let save_history_label = $element(
                options,
                "label",
                "display: block; margin: 10px;",
                lang.dialog.save_history
            );
            let save_history_input = $element(
                save_history_label,
                "input",
                "float: left;",
                "checkbox"
            );
            save_history_input.checked = await GM_getValue("save_history", true);
            save_history_input.onchange = () => {
                GM_setValue("save_history", save_history_input.checked);
            };
            let clear_history = $element(
                save_history_label,
                "label",
                "display: inline-block; margin: 0 10px; color: LinkText; text-decoration: underline; cursor: pointer;",
                lang.dialog.clear_history
            );
            clear_history.onclick = () => {
                if (confirm(lang.dialog.clear_confirm)) {
                    history = [];
                    GM_setValue("download_history", []);
                }
            };
            let show_sensitive_label = $element(
                options,
                "label",
                "display: block; margin: 10px;",
                lang.dialog.show_sensitive
            );
            let show_sensitive_input = $element(
                show_sensitive_label,
                "input",
                "float: left;",
                "checkbox"
            );
            show_sensitive_input.checked = await GM_getValue("show_sensitive", false);
            show_sensitive_input.onchange = () => {
                show_sensitive = show_sensitive_input.checked;
                GM_setValue("show_sensitive", show_sensitive);
            };
            let filename_div = $element(
                dialog,
                "div",
                "margin: 10px; border: 1px solid #ccc; border-radius: 5px;"
            );
            let filename_label = $element(
                filename_div,
                "label",
                "display: block; margin: 10px 15px;",
                lang.dialog.pattern
            );
            let filename_input = $element(
                filename_label,
                "textarea",
                "display: block; min-width: 500px; max-width: 500px; min-height: 100px; font-size: inherit; background: white; color: black;",
                await GM_getValue("filename", filename)
            );
            let filename_tags = $element(
                filename_div,
                "label",
                "display: table; margin: 10px;",
                `
<span class="tmd-tag" title="user name">{user-name}</span>
<span class="tmd-tag" title="The user name after @ sign.">{user-id}</span>
<span class="tmd-tag" title="example: 1234567890987654321">{status-id}</span>
<span class="tmd-tag" title="{date-time} : Posted time in UTC.\n{date-time-local} : Your local time zone.\n\nDefault:\nYYYYMMDD-hhmmss => 20201231-235959\n\nExample of custom:\n{date-time:DD-MMM-YY hh.mm} => 31-DEC-21 23.59">{date-time}</span><br>
<span class="tmd-tag" title="Text content in tweet.">{full-text}</span>
<span class="tmd-tag" title="Type of &#34;video&#34; or &#34;photo&#34; or &#34;gif&#34;.">{file-type}</span>
<span class="tmd-tag" title="Original filename from URL.">{file-name}</span>
`
            );
            filename_input.selectionStart = filename_input.value.length;
            filename_tags.querySelectorAll(".tmd-tag").forEach((tag) => {
                tag.onclick = () => {
                    let ss = filename_input.selectionStart;
                    let se = filename_input.selectionEnd;
                    filename_input.value =
                        filename_input.value.substring(0, ss) +
                        tag.innerText +
                        filename_input.value.substring(se);
                    filename_input.selectionStart = ss + tag.innerText.length;
                    filename_input.selectionEnd = ss + tag.innerText.length;
                    filename_input.focus();
                };
            });
            let btn_save = $element(
                title,
                "label",
                "float: right;",
                lang.dialog.save,
                "tmd-btn"
            );
            btn_save.onclick = async () => {
                await GM_setValue("filename", filename_input.value);
                wapper.remove();
            };
        },
        fetchPublicMedia: async function (id) {
            const token = ((Number(id) / 1e15) * Math.PI).toString(36).replace(/[0.]/g, "");
            const data = await new Promise((resolve, reject) => GM_xmlhttpRequest({
                url: "https://cdn.syndication.twimg.com/tweet-result?" +
                    new URLSearchParams({id, lang: "en", token}),
                method: "GET", anonymous: true, responseType: "json", timeout: 15000,
                onload: res => res.status === 200 ? resolve(res.response) :
                    reject(new Error("Syndication HTTP " + res.status)),
                onerror: () => reject(new Error("Syndication request failed")),
                ontimeout: () => reject(new Error("Syndication timeout"))
            }));
            if (data?.id_str !== id || !data.user || !data.mediaDetails?.length)
                throw new Error("Public media unavailable");
            return {legacy: {full_text: data.text, created_at: data.created_at, media: data.mediaDetails},
                core: {user_results: {result: {legacy: data.user}}}};
        },
        fetchJson: async function (status_id, retry = 0) {
            let base_url = `https://${host}/i/api/graphql/2ICDjqPd81tulZcYrtpTuQ/TweetResultByRestId`;
            let variables = {
                tweetId: status_id,
                with_rux_injections: false,
                includePromotedContent: true,
                withCommunity: true,
                withQuickPromoteEligibilityTweetFields: true,
                withBirdwatchNotes: true,
                withVoice: true,
                withV2Timeline: true,
            };
            let features = {
                articles_preview_enabled: true,
                c9s_tweet_anatomy_moderator_badge_enabled: true,
                communities_web_enable_tweet_community_results_fetch: false,
                creator_subscriptions_quote_tweet_preview_enabled: false,
                creator_subscriptions_tweet_preview_api_enabled: false,
                freedom_of_speech_not_reach_fetch_enabled: true,
                graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
                longform_notetweets_consumption_enabled: false,
                longform_notetweets_inline_media_enabled: true,
                longform_notetweets_rich_text_read_enabled: false,
                premium_content_api_read_enabled: false,
                profile_label_improvements_pcf_label_in_post_enabled: true,
                responsive_web_edit_tweet_api_enabled: false,
                responsive_web_enhance_cards_enabled: false,
                responsive_web_graphql_exclude_directive_enabled: false,
                responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
                responsive_web_graphql_timeline_navigation_enabled: false,
                responsive_web_grok_analysis_button_from_backend: false,
                responsive_web_grok_analyze_button_fetch_trends_enabled: false,
                responsive_web_grok_analyze_post_followups_enabled: false,
                responsive_web_grok_image_annotation_enabled: false,
                responsive_web_grok_share_attachment_enabled: false,
                responsive_web_grok_show_grok_translated_post: false,
                responsive_web_jetfuel_frame: false,
                responsive_web_media_download_video_enabled: false,
                responsive_web_twitter_article_tweet_consumption_enabled: true,
                rweb_tipjar_consumption_enabled: true,
                rweb_video_screen_enabled: false,
                standardized_nudges_misinfo: true,
                tweet_awards_web_tipping_enabled: false,
                tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled: true,
                tweetypie_unmention_optimization_enabled: false,
                verified_phone_label_enabled: false,
                view_counts_everywhere_api_enabled: true,
            };
            let url = encodeURI(
                `${base_url}?variables=${JSON.stringify(
                    variables
                )}&features=${JSON.stringify(features)}`
            );
            let cookies = this.getCookie();
            let headers = {
                authorization:
                    "Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA",
                "x-twitter-active-user": "yes",
                "x-twitter-client-language": cookies.lang,
                "x-csrf-token": cookies.ct0,
            };
            if (!cookies.ct0) delete headers["x-csrf-token"];
            if (!cookies.lang) delete headers["x-twitter-client-language"];
            if (cookies.gt && !cookies.ct0) headers["x-guest-token"] = cookies.gt;
            let response = await fetch(url, { headers: headers });
            if (response.status === 429 && retry < 1) {
                let retryAfter = Number(response.headers.get("retry-after"));
                let reset = Number(response.headers.get("x-rate-limit-reset"));
                let wait = retryAfter ? retryAfter * 1000 :
                    reset ? Math.max(1000, reset * 1000 - Date.now()) :
                    Math.min(60000, 5000 * Math.pow(2, retry));
                if (wait > 15000) throw Object.assign(new Error("X rate limit"), {status: 429});
                await this.sleep(wait);
                return this.fetchJson(status_id, retry + 1);
            }
            if (!response.ok) throw Object.assign(new Error(`Twitter API HTTP ${response.status}`), {status: response.status});
            let tweet_detail = await response.json();
            let tweet_result = tweet_detail.data.tweetResult.result;
            return tweet_result.tweet || tweet_result;
        },
        getCookie: function (name) {
            let cookies = {};
            document.cookie
                .split(";")
                .filter((n) => n.indexOf("=") > 0)
                .forEach((n) => {
                    n.replace(/^([^=]+)=(.+)$/, (match, name, value) => {
                        cookies[name.trim()] = value.trim();
                    });
                });
            return name ? cookies[name] : cookies;
        },
        storage: async function (value) {
            let data = GM_getValue("download_history", []);
            let data_length = data.length;
            if (value) {
                if (Array.isArray(value)) data = data.concat(value);
                else if (data.indexOf(value) < 0) data.push(value);
            } else return data;
            if (data.length > data_length) GM_setValue("download_history", data);
        },
        storage_obsolete: function (is_remove) {
            let data = JSON.parse(localStorage.getItem("history") || "[]");
            if (is_remove) localStorage.removeItem("history");
            else return data;
        },
        formatDate: function (i, o, tz) {
            let d = new Date(i);
            if (tz) d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
            let m = [
                "JAN",
                "FEB",
                "MAR",
                "APR",
                "MAY",
                "JUN",
                "JUL",
                "AUG",
                "SEP",
                "OCT",
                "NOV",
                "DEC",
            ];
            let v = {
                YYYY: d.getUTCFullYear().toString(),
                YY: d.getUTCFullYear().toString(),
                MM: d.getUTCMonth() + 1,
                MMM: m[d.getUTCMonth()],
                DD: d.getUTCDate(),
                hh: d.getUTCHours(),
                mm: d.getUTCMinutes(),
                ss: d.getUTCSeconds(),
                h2: d.getUTCHours() % 12,
                ap: d.getUTCHours() < 12 ? "AM" : "PM",
            };
            return o.replace(/(YY(YY)?|MMM?|DD|hh|mm|ss|h2|ap)/g, (n) =>
                ("0" + v[n]).substr(-n.length)
            );
        },

        language: {
            en: {
                download: "Download",
                batch: "Download missing media",
                stop: "Stop",
                stopped: "Stopped",
                nothing: "No pending posts found",
                confirmPosts: "Download media from {count} pending posts?",
                stalled: "Timeline loading stalled",
                failures: "Failed posts",
                collecting: "Collecting", no_media: "No media found",
                download_all_done: "Finished processing {count} media files.", rate_limited: "Rate limited, waiting",
                download_all_failed: "Batch download failed: {error}",
                completed: "Download Completed",
                settings: "Settings",
                dialog: {
                    title: "Download Settings",
                    save: "Save",
                    save_history: "Remember download history",
                    clear_history: "(Clear)",
                    clear_confirm: "Clear download history?",
                    show_sensitive: "Always show sensitive content",
                    pattern: "File Name Pattern",
                },
            },
            ja: {
                download: "ダウンロード",
                batch: "未保存メディアを保存",
                stop: "停止",
                stopped: "停止しました",
                nothing: "未保存の投稿はありません",
                confirmPosts: "未保存の投稿 {count} 件からダウンロードしますか？",
                stalled: "タイムラインの読み込みが停止しました",
                failures: "失敗した投稿",
                collecting: "収集中", no_media: "メディアが見つかりません",
                download_all_done: "{count} 件の処理が完了しました。", rate_limited: "制限中、待機しています",
                download_all_failed: "一括ダウンロードに失敗しました: {error}",
                completed: "ダウンロード完了",
                settings: "設定",
                dialog: {
                    title: "ダウンロード設定",
                    save: "保存",
                    save_history: "ダウンロード履歴を保存する",
                    clear_history: "(クリア)",
                    clear_confirm: "ダウンロード履歴を削除する？",
                    show_sensitive: "センシティブな内容を常に表示する",
                    pattern: "ファイル名パターン",
                },
            },
            zh: {
                download: "下载",
                batch: "下载全部未下载媒体",
                stop: "停止",
                stopped: "已停止",
                nothing: "未发现待下载帖子",
                confirmPosts: "从扫描到的 {count} 条待下载帖子下载媒体？",
                stalled: "时间线加载中断，请稍后重试",
                failures: "失败帖子",
                collecting: "正在收集", no_media: "未找到媒体",
                download_all_done: "已完成 {count} 个媒体文件的处理。", rate_limited: "遇到速率限制，正在等待",
                download_all_failed: "批量下载失败：{error}",
                completed: "下载完成",
                settings: "设置",
                dialog: {
                    title: "下载设置",
                    save: "保存",
                    save_history: "保存下载记录",
                    clear_history: "(清除)",
                    clear_confirm: "确认要清除下载记录？",
                    show_sensitive: "自动显示敏感的内容",
                    pattern: "文件名格式",
                },
            },
            "zh-Hant": {
                download: "下載",
                batch: "下載全部未下載媒體",
                stop: "停止",
                stopped: "已停止",
                nothing: "未發現待下載貼文",
                confirmPosts: "從掃描到的 {count} 則待下載貼文下載媒體？",
                stalled: "時間線載入中斷，請稍後重試",
                failures: "失敗貼文",
                collecting: "正在收集", no_media: "未找到媒體",
                download_all_done: "已完成 {count} 個媒體檔案的處理。", rate_limited: "遇到速率限制，正在等待",
                download_all_failed: "批量下載失敗：{error}",
                completed: "下載完成",
                settings: "設置",
                dialog: {
                    title: "下載設置",
                    save: "保存",
                    save_history: "保存下載記錄",
                    clear_history: "(清除)",
                    clear_confirm: "確認要清除下載記錄？",
                    show_sensitive: "自動顯示敏感的内容",
                    pattern: "文件名規則",
                },
            },
        },
        css: `
/* 信息流页面按钮 - 默认深浅色，hover 时蓝色 */
:root {--tmd-surface:white;--tmd-text:#0f1419;--tmd-line:#cfd9de;--tmd-muted:#536471;}
:root[data-tmd-theme="dark"] {--tmd-surface:#15202b;--tmd-text:#eff3f4;--tmd-line:#536471;--tmd-muted:#8b98a5;}
button.tmd-down {border:0; background:transparent; padding:0; cursor:pointer;}
.tmd-download-all-container {
  position:fixed; left:50%; bottom:calc(1rem + env(safe-area-inset-bottom));
  transform:translateX(-50%); z-index:1000;
  display:grid; justify-items:center; gap:.4rem; max-width:min(24rem,90vw);
  font:500 15px/1.35 TwitterChirp,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;
}
@media (max-width:700px) {
  .tmd-download-all-container {bottom:calc(4.5rem + env(safe-area-inset-bottom));}
}
.tmd-download-all-container output:empty {display:none;}
.tmd-download-all-container output:not(:empty), .tmd-download-all {
  padding:8px 16px; border-radius:9999px; box-shadow:0 2px 8px #0002;
}
.tmd-download-all-container output:not(:empty) {background:var(--tmd-surface);color:var(--tmd-text);border:1px solid var(--tmd-line);}
.tmd-download-all {min-height:36px;border:1px solid transparent;background:var(--tmd-text);color:var(--tmd-surface);font:inherit;font-weight:700;cursor:pointer;}
.tmd-down:focus-visible,.tmd-download-all:focus-visible {outline:3px solid #1d9bf0;outline-offset:2px;}
button.tmd-post {min-width:34px;min-height:34px;border-radius:50%;}
button.tmd-post:hover {background:#1d9bf01c;}
.tmd-settings {background:var(--tmd-surface)!important;color:var(--tmd-text)!important;border-radius:16px!important;
  padding:1rem;box-sizing:border-box;max-width:94vw;max-height:90vh;overflow:auto;
  box-shadow:0 16px 50px #0004;font:14px/1.5 system-ui,sans-serif;}
.tmd-settings input {max-width:100%;box-sizing:border-box;accent-color:#1268a1;}
.tmd-down {margin-left: 12px; order: 99;}

/* 默认状态 - 深色文字 */
.tmd-down svg {color: rgb(83, 100, 113);}

/* Hover 状态 - Twitter 蓝色 #1D9BF0 */
.tmd-down:hover > div > div > div > div {color: rgb(29, 155, 240);}
.tmd-down:hover > div > div > div > div > div {
  background-color: rgba(29, 155, 240, 0.1);
}
.tmd-down:active > div > div > div > div > div {
  background-color: rgba(29, 155, 240, 0.2);
}
.tmd-down:hover svg {color: rgb(29, 155, 240);}
.tmd-down:hover div:first-child:not(:last-child) {
  background-color: rgba(29, 155, 240, 0.1);
}
.tmd-down:active div:first-child:not(:last-child) {
  background-color: rgba(29, 155, 240, 0.2);
}

/* 深色模式 - 默认浅色，hover 时蓝色 */
@media (prefers-color-scheme: dark) {
  .tmd-down svg {color: rgb(113, 118, 123);}
  .tmd-down:hover > div > div > div > div {color: rgb(29, 155, 240);}
  .tmd-down:hover > div > div > div > div > div {
    background-color: rgba(29, 155, 240, 0.1);
  }
  .tmd-down:active > div > div > div > div > div {
    background-color: rgba(29, 155, 240, 0.2);
  }
  .tmd-down:hover svg {color: rgb(29, 155, 240);}
  .tmd-down:hover div:first-child:not(:last-child) {
    background-color: rgba(29, 155, 240, 0.1);
  }
  .tmd-down:active div:first-child:not(:last-child) {
    background-color: rgba(29, 155, 240, 0.2);
  }
}

/* 媒体页按钮 - 与信息流一致的配色 + hover 时毛玻璃 */
.tmd-down.tmd-media {position: absolute; right: 0;}
.tmd-down.tmd-media > div {
  display: flex;
  border-radius: 99px;
  margin: 2px;
  transition: all 0.2s ease;
}
/* 默认状态 - 灰色图标（与信息流一致） */
.tmd-down.tmd-media > div > div {
  display: flex; 
  margin: 6px; 
  color: rgb(83, 100, 113);
}
/* Hover 状态 - Twitter 蓝色 + 毛玻璃背景 */
.tmd-down.tmd-media:hover > div {
  background-color: rgba(29, 155, 240, 0.85);
  backdrop-filter: blur(12px) saturate(180%);
  -webkit-backdrop-filter: blur(12px) saturate(180%);
  box-shadow: 0 2px 8px rgba(29, 155, 240, 0.3);
}
.tmd-down.tmd-media:hover > div > div {color: rgb(255, 255, 255);}

/* 深色模式 - 浅灰色图标（与信息流一致） */
@media (prefers-color-scheme: dark) {
  .tmd-down.tmd-media > div > div {color: rgb(113, 118, 123);}
  .tmd-down.tmd-media:hover > div {
    background-color: rgba(29, 155, 240, 0.85);
    backdrop-filter: blur(12px) saturate(180%);
    -webkit-backdrop-filter: blur(12px) saturate(180%);
    box-shadow: 0 2px 8px rgba(29, 155, 240, 0.3);
  }
  .tmd-down.tmd-media:hover > div > div {color: rgb(255, 255, 255);}
}

/* 图标状态 */
.tmd-down g {display: none;}
.tmd-down.download g.download, .tmd-down.completed g.completed, .tmd-down.loading g.loading, .tmd-down.failed g.failed {display: unset;}
.tmd-down.loading svg {animation: spin 1s linear infinite;}
@keyframes spin {0% {transform: rotate(0deg);} 100% {transform: rotate(360deg);}}

/* 设置面板按钮和标签 - 深浅色自适应 */
.tmd-btn {
  display: inline-block; 
  background-color: rgb(15, 20, 25); 
  color: rgb(255, 255, 255); 
  padding: 0 20px; 
  border-radius: 99px;
  font-weight: 600;
  transition: background-color 0.2s;
}
.tmd-btn:hover {background-color: rgba(15, 20, 25, 0.9);}

.tmd-tag {
  display: inline-block; 
  background-color: transparent; 
  color: rgb(15, 20, 25); 
  padding: 0 10px; 
  border-radius: 10px; 
  border: 1px solid rgb(207, 217, 222);
  font-weight: 600;
  margin: 5px;
  transition: background-color 0.2s;
  cursor: pointer;
}
.tmd-tag:hover {background-color: rgba(15, 20, 25, 0.08);}

@media (prefers-color-scheme: dark) {
  .tmd-btn {background-color: rgb(239, 243, 244); color: rgb(15, 20, 25);}
  .tmd-btn:hover {background-color: rgba(239, 243, 244, 0.9);}
  .tmd-tag {color: rgb(239, 243, 244); border-color: rgb(83, 100, 113);}
  .tmd-tag:hover {background-color: rgba(239, 243, 244, 0.08);}
}

/* 下载进度通知器 - 增大尺寸 + 毛玻璃效果 */
.tmd-notifier {
  display: none;
  position: fixed;
  left: 20px;
  bottom: 20px;
  color: rgb(15, 20, 25);
  background: rgba(255, 255, 255, 0.85);
  backdrop-filter: blur(12px) saturate(180%);
  -webkit-backdrop-filter: blur(12px) saturate(180%);
  border: 1px solid rgba(207, 217, 222, 0.8);
  border-radius: 20px;
  padding: 12px 16px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.08), 0 1px 2px rgba(0, 0, 0, 0.04);
  font-size: 15px;
  font-weight: 500;
  transition: all 0.2s ease;
  z-index: 9999;
}

.tmd-notifier.running {
  display: flex;
  align-items: center;
  gap: 8px;
  animation: slideIn 0.3s ease;
}

@keyframes slideIn {
  from {
    opacity: 0;
    transform: translateY(10px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.tmd-notifier label {
  display: inline-flex;
  align-items: center;
  margin: 0 2px;
  padding: 6px 8px;
  border-radius: 10px;
  transition: background-color 0.2s;
  font-variant-numeric: tabular-nums;
  min-width: 32px;
  justify-content: center;
  font-size: 15px;
  font-weight: 600;
}

.tmd-notifier label:hover {
  background-color: rgba(15, 20, 25, 0.05);
}

.tmd-notifier label:before {
  content: " ";
  width: 24px;
  height: 24px;
  margin-right: 6px;
  background-position: center;
  background-repeat: no-repeat;
  background-size: 20px 20px;
  display: inline-block;
}

.tmd-notifier label:nth-child(1):before {
  background-image: url("data:image/svg+xml;charset=utf8,<svg xmlns='http://www.w3.org/2000/svg' width='20' height='20' viewBox='0 0 24 24'><path d='M3,14 v5 q0,2 2,2 h14 q2,0 2,-2 v-5 M7,10 l4,4 q1,1 2,0 l4,-4 M12,3 v11' fill='none' stroke='%23536471' stroke-width='2' stroke-linecap='round' /></svg>");
}

.tmd-notifier label:nth-child(2):before {
  background-image: url("data:image/svg+xml;charset=utf8,<svg xmlns='http://www.w3.org/2000/svg' width='20' height='20' viewBox='0 0 24 24'><path d='M12,2 a1,1 0 0 1 0,20 a1,1 0 0 1 0,-20 M12,5 v7 h6' fill='none' stroke='%23536471' stroke-width='2' stroke-linejoin='round' stroke-linecap='round' /></svg>");
}

.tmd-notifier label:nth-child(3):before {
  background-image: url("data:image/svg+xml;charset=utf8,<svg xmlns='http://www.w3.org/2000/svg' width='20' height='20' viewBox='0 0 24 24'><path d='M12,0 a2,2 0 0 0 0,24 a2,2 0 0 0 0,-24' fill='%231D9BF0' stroke='none' /><path d='M14.5,5 a1,1 0 0 0 -5,0 l0.5,9 a1,1 0 0 0 4,0 z M12,17 a2,2 0 0 0 0,5 a2,2 0 0 0 0,-5' fill='%23fff' stroke='none' /></svg>");
}

.tmd-notifier label:last-child {
  cursor: pointer;
  padding: 6px 10px;
  background-color: rgba(29, 155, 240, 0.1);
  color: rgb(29, 155, 240);
  border-radius: 10px;
  font-weight: 700;
}

.tmd-notifier label:last-child:hover {
  background-color: rgba(29, 155, 240, 0.15);
}

/* 深色模式下的通知器样式 */
@media (prefers-color-scheme: dark) {
  .tmd-notifier {
    color: rgb(231, 233, 234);
    background: rgba(32, 35, 39, 0.85);
    backdrop-filter: blur(12px) saturate(180%);
    -webkit-backdrop-filter: blur(12px) saturate(180%);
    border-color: rgba(83, 100, 113, 0.4);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.3), 0 1px 2px rgba(0, 0, 0, 0.2);
  }
  
  .tmd-notifier label:hover {
    background-color: rgba(239, 243, 244, 0.08);
  }
  
  .tmd-notifier label:nth-child(1):before {
    background-image: url("data:image/svg+xml;charset=utf8,<svg xmlns='http://www.w3.org/2000/svg' width='20' height='20' viewBox='0 0 24 24'><path d='M3,14 v5 q0,2 2,2 h14 q2,0 2,-2 v-5 M7,10 l4,4 q1,1 2,0 l4,-4 M12,3 v11' fill='none' stroke='%23E7E9EA' stroke-width='2' stroke-linecap='round' /></svg>");
  }
  
  .tmd-notifier label:nth-child(2):before {
    background-image: url("data:image/svg+xml;charset=utf8,<svg xmlns='http://www.w3.org/2000/svg' width='20' height='20' viewBox='0 0 24 24'><path d='M12,2 a1,1 0 0 1 0,20 a1,1 0 0 1 0,-20 M12,5 v7 h6' fill='none' stroke='%23E7E9EA' stroke-width='2' stroke-linejoin='round' stroke-linecap='round' /></svg>");
  }
  
  .tmd-notifier label:last-child {
    background-color: rgba(29, 155, 240, 0.15);
  }
  
  .tmd-notifier label:last-child:hover {
    background-color: rgba(29, 155, 240, 0.2);
  }
}

/* 图片按钮样式 */
.tmd-down.tmd-img {position: absolute; right: 0; bottom: 0; display: none !important;}
.tmd-down.tmd-img > div {
  display: flex;
  border-radius: 99px;
  margin: 2px;
  background-color: rgba(255, 255, 255, 0.7);
  backdrop-filter: blur(8px);
  transition: all 0.2s;
}
.tmd-down.tmd-img > div > div {display: flex; margin: 6px; color: rgb(15, 20, 25) !important;}
.tmd-down.tmd-img:not(:hover) > div > div {filter: drop-shadow(0 0 1px rgba(0, 0, 0, 0.5));}
.tmd-down.tmd-img:hover > div {background-color: rgba(255, 255, 255, 0.9);}
.tmd-down.tmd-img:hover > div > div {color: rgb(15, 20, 25) !important;}

@media (prefers-color-scheme: dark) {
  .tmd-down.tmd-img > div {background-color: rgba(0, 0, 0, 0.7);}
  .tmd-down.tmd-img > div > div {color: rgb(239, 243, 244) !important;}
  .tmd-down.tmd-img:not(:hover) > div > div {filter: drop-shadow(0 0 1px rgba(255, 255, 255, 0.5));}
  .tmd-down.tmd-img:hover > div {background-color: rgba(0, 0, 0, 0.9);}
  .tmd-down.tmd-img:hover > div > div {color: rgb(239, 243, 244) !important;}
}

:hover > .tmd-down.tmd-img, .tmd-img.loading, .tmd-img.completed, .tmd-img.failed {display: block !important;}
.tweet-detail-action-item {width: 20% !important;}
.tmd-settings textarea {background:var(--tmd-surface);color:var(--tmd-text);border:1px solid var(--tmd-line);border-radius:8px;}
.tmd-settings .tmd-tag {color:var(--tmd-text);border-color:var(--tmd-line);}
.tmd-settings .tmd-btn {background:var(--tmd-text);color:var(--tmd-surface);}
.tmd-notifier {background:var(--tmd-surface);color:var(--tmd-text);border-color:var(--tmd-line);}
button.tmd-down svg {color:var(--tmd-muted);}
button.tmd-down:hover svg {color:#1d9bf0;}
.tmd-down g.completed path,.tmd-down g.loading path,.tmd-down g.loading circle {stroke:currentColor;}
.tmd-download-all:hover {filter:brightness(.91);}

`,
        css_ss: `
/* show sensitive in media tab */
li[role="listitem"]>div>div>div>div:not(:last-child) {filter: none;}
li[role="listitem"]>div>div>div>div+div:last-child {display: none;}
`,
        svg: `
<g class="download"><path d="M3,14 v5 q0,2 2,2 h14 q2,0 2,-2 v-5 M7,10 l4,4 q1,1 2,0 l4,-4 M12,3 v11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></g>
<g class="completed"><path d="M3,14 v5 q0,2 2,2 h14 q2,0 2,-2 v-5 M7,10 l3,4 q1,1 2,0 l8,-11" fill="none" stroke="#0F1419" stroke-width="2" stroke-linecap="round" /></g>
<g class="loading"><circle cx="12" cy="12" r="10" fill="none" stroke="#0F1419" stroke-width="4" opacity="0.4" /><path d="M12,2 a10,10 0 0 1 10,10" fill="none" stroke="#0F1419" stroke-width="4" stroke-linecap="round" /></g>
<g class="failed"><circle cx="12" cy="12" r="11" fill="#f33" stroke="currentColor" stroke-width="2" opacity="0.8" /><path d="M14,5 a1,1 0 0 0 -4,0 l0.5,9.5 a1.5,1.5 0 0 0 3,0 z M12,17 a2,2 0 0 0 0,4 a2,2 0 0 0 0,-4" fill="#fff" stroke="none" /></g>
`,
    };
})();

TMD.init();
