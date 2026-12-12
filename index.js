import { QUICK_SKILLS, buildDirectorPrompt } from './modules/prompts.js';
import { parseAIResponse, estimateTokens } from './modules/parser.js';
import {
    encodeCardToPngBlob,
    decodeCardFile,
    buildCharaV2Json,
    normalizeImportedCard,
    importCardDirectlyToTavern,
    fetchWorldInfoByName,
    updateExistingCharacterInTavern,
} from './modules/pngCard.js';
import {
    STATUS_THEMES,
    getPresetStatusTemplate,
    compileStatusBundle,
    validateAndPreviewRegex,
} from './modules/statusEngine.js';

const STORAGE_KEY = 'st_card_director_state_v1';

function createEmptyCard(name = '新角色卡') {
    return {
        id: `card_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name,
        avatarDataUrl: '',
        description: '',
        personality: '',
        scenario: '',
        first_mes: '',
        mes_example: '',
        system_prompt: '',
        post_history_instructions: '',
        creator_notes: '',
        alternate_greetings: [],
        tags: '',
        lorebook: [],
        regex_scripts: [],
        statusConfig: null,
        statusSample: '',
        chat: [
            {
                id: 'welcome',
                role: 'ai',
                displayText: '欢迎来到【导演写卡台 · 纯世界书版】！\n\n我直接复用你 TauriTavern 当前选中的 API 与预设。\n所有角色档案、三面性、性格、世界观、NPC 和状态栏规则都会自动写入【世界书】（卡面保持留空），开场白独立管理。点下方快捷技能或直接输入要求即可开始！',
                raw: '',
                patches: [],
            },
        ],
    };
}

function loadState() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed.cards) && parsed.cards.length) return parsed;
        }
    } catch (e) {
        console.warn('[CardDirector] 读取本地草稿失败:', e);
    }
    const first = createEmptyCard('未命名角色');
    return {
        activeCardId: first.id,
        genMode: 'quiet', // 'quiet' 复用当前酒馆预设 | 'raw' 纯净直连
        cards: [first],
    };
}

const state = loadState();
let activeTab = 'chat';
let activeSkillId = null;
let isGenerating = false;

function saveState() {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
        console.warn('[CardDirector] 本地保存超限，尝试精简头像缓存:', e);
    }
}

function getCard() {
    let card = state.cards.find(c => c.id === state.activeCardId);
    if (!card) {
        card = state.cards[0] || createEmptyCard();
        state.activeCardId = card.id;
    }
    return card;
}

function toast(msg, type = 'info') {
    if (window.toastr && typeof window.toastr[type] === 'function') {
        window.toastr[type](msg, '导演写卡台');
    } else {
        console.log(`[CardDirector][${type}] ${msg}`);
    }
}

function esc(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

/**
 * 调用酒馆原生生成接口（自动沿用当前 API、模型和预设）
 */
async function callTavernLLM(promptText) {
    const ctx = window.SillyTavern?.getContext?.();
    if (!ctx) {
        throw new Error('未检测到 SillyTavern / TauriTavern 运行环境');
    }
    if (state.genMode === 'raw' && typeof ctx.generateRaw === 'function') {
        const res = await ctx.generateRaw({
            prompt: promptText,
            systemPrompt: '你是专业 SillyTavern 角色卡导演助手，请严格遵循结构化 XML 标签协议输出。',
        });
        return typeof res === 'string' ? res : String(res ?? '');
    }
    if (typeof ctx.generateQuietPrompt === 'function') {
        const res = await ctx.generateQuietPrompt({
            quietPrompt: promptText,
            quietToLoud: false,
            skipWIAN: true,
        });
        return typeof res === 'string' ? res : String(res ?? '');
    }
    if (typeof ctx.generateRaw === 'function') {
        return String(await ctx.generateRaw({ prompt: promptText }) ?? '');
    }
    throw new Error('当前版本酒馆未暴露 generateQuietPrompt / generateRaw 接口');
}

function applyStatusBundleToCard(card, bundle, alsoAppendGreeting = false) {
    const compiled = compileStatusBundle(bundle);
    card.statusConfig = {
        tagName: bundle.tagName || 'status_panel',
        theme: bundle.theme || 'modern',
        title: bundle.title || '角色状态面板',
        variables: Array.isArray(bundle.variables) ? bundle.variables : [],
        updateRules: bundle.updateRules || '',
    };
    card.statusSample = compiled.sampleBlock;

    // 更新或追加对应正则脚本
    const idxR = (card.regex_scripts || []).findIndex(r => r.id === compiled.regexScript.id);
    if (idxR >= 0) card.regex_scripts[idxR] = compiled.regexScript;
    else card.regex_scripts.push(compiled.regexScript);

    // 更新或追加对应世界书蓝灯规则条目
    const idxL = (card.lorebook || []).findIndex(l => l.id === compiled.loreEntry.id);
    if (idxL >= 0) card.lorebook[idxL] = compiled.loreEntry;
    else card.lorebook.unshift(compiled.loreEntry);

    // 可选：将初始状态块追加到首条开场白末尾
    if (alsoAppendGreeting) {
        const tag = card.statusConfig.tagName;
        const cleanFirst = (card.first_mes || '').replace(new RegExp(`<${tag}>[\\s\\S]*?<\\/${tag}>`, 'gi'), '').trim();
        card.first_mes = cleanFirst ? `${cleanFirst}\n\n${compiled.sampleBlock}` : compiled.sampleBlock;
    }
    saveState();
    return compiled;
}

function applyPatch(patch) {
    const card = getCard();
    if (patch.type === 'field') {
        card[patch.fieldName] = patch.content;
        saveState();
        toast(`已写入【${patch.label}】`, 'success');
    } else if (patch.type === 'greeting') {
        if (patch.mode === 'first') {
            card.first_mes = patch.content;
            toast('已更新首条开场白', 'success');
        } else {
            card.alternate_greetings.push(patch.content);
            toast(`已追加为第 ${card.alternate_greetings.length} 条多开场白`, 'success');
        }
        saveState();
    } else if (patch.type === 'lore') {
        const exist = card.lorebook.find(l => l.title === patch.title);
        if (exist) {
            exist.keys = patch.keys;
            exist.content = patch.content;
            exist.constant = patch.constant;
            exist.depth = patch.depth;
            toast(`已更新世界书条目：${patch.title}`, 'success');
        } else {
            card.lorebook.push({
                id: `lore_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                title: patch.title,
                keys: patch.keys,
                content: patch.content,
                constant: patch.constant,
                depth: patch.depth,
                enabled: true,
            });
            toast(`已新增世界书条目：${patch.title}`, 'success');
        }
        saveState();
    } else if (patch.type === 'status_bundle' && patch.ok && patch.bundle) {
        const compiled = applyStatusBundleToCard(card, patch.bundle, true);
        if (compiled.validation.ok) {
            toast('状态栏正则编译校验通过！已自动写入正则、世界书规则与开场白', 'success');
        } else {
            toast('已写入状态栏，但校验有警告，请切到「状态栏」页查看', 'warning');
        }
    }
    renderAll();
}

function captureCardCheckpoint(card) {
    return JSON.parse(JSON.stringify({
        name: card.name || '',
        tags: card.tags || '',
        first_mes: card.first_mes || '',
        alternate_greetings: card.alternate_greetings || [],
        lorebook: card.lorebook || [],
        regex_scripts: card.regex_scripts || [],
        statusConfig: card.statusConfig || null,
        statusSample: card.statusSample || '',
    }));
}

function restoreCardCheckpoint(card, snap) {
    if (!snap) return;
    const copy = JSON.parse(JSON.stringify(snap));
    card.name = copy.name;
    card.tags = copy.tags;
    card.first_mes = copy.first_mes;
    card.alternate_greetings = copy.alternate_greetings || [];
    card.lorebook = copy.lorebook || [];
    card.regex_scripts = copy.regex_scripts || [];
    card.statusConfig = copy.statusConfig || null;
    card.statusSample = copy.statusSample || '';
}

async function handleSendMessage(customText = null) {
    if (isGenerating) return;
    const card = getCard();
    const inputEl = document.getElementById('cd-chat-input');
    const userMsg = (customText ?? inputEl?.value ?? '').trim();
    if (!userMsg) return;

    if (inputEl && customText === null) inputEl.value = '';
    card.chat.push({
        id: `m_${Date.now()}_u`,
        role: 'user',
        displayText: userMsg,
        raw: userMsg,
        patches: [],
        skillId: activeSkillId,
        snapshot: captureCardCheckpoint(card),
    });
    isGenerating = true;
    saveState();
    renderChatPanel();

    const loadingId = `m_${Date.now()}_ai`;
    card.chat.push({
        id: loadingId,
        role: 'ai',
        displayText: '⏳ 正在通过酒馆当前预设生成中，请稍候...',
        raw: '',
        patches: [],
        pending: true,
    });
    renderChatPanel();

    try {
        const prompt = buildDirectorPrompt({
            card,
            chatHistory: card.chat.filter(m => !m.pending && m.id !== 'welcome'),
            userMessage: userMsg,
            activeSkillId,
        });
        const reply = await callTavernLLM(prompt);
        const parsed = parseAIResponse(reply);
        const msgObj = card.chat.find(m => m.id === loadingId);
        if (msgObj) {
            msgObj.pending = false;
            msgObj.raw = reply;
            msgObj.displayText = parsed.displayText || (parsed.patches.length ? '已生成以下结构化模块，点击按钮即可一键入卡：' : reply);
            msgObj.patches = parsed.patches;
        }
    } catch (err) {
        const msgObj = card.chat.find(m => m.id === loadingId);
        if (msgObj) {
            msgObj.pending = false;
            msgObj.displayText = `❌ 生成失败：${err.message}\n\n请确认 TauriTavern 已连接可用 API 并选择了模型。`;
        }
        toast(`生成失败: ${err.message}`, 'error');
    } finally {
        isGenerating = false;
        saveState();
        renderChatPanel();
    }
}

function renderChatPanel() {
    const card = getCard();
    const list = document.getElementById('cd-chat-list');
    if (!list) return;

    list.innerHTML = card.chat.map((m, mi) => {
        if (m.role === 'user') {
            return `<div class="cd-msg-user-wrap">
                <div class="cd-msg cd-msg-user">${esc(m.displayText)}</div>
                <button type="button" class="cd-revert-btn" data-revert-to="${mi}">↩ 撤销到此节点</button>
            </div>`;
        }
        const patchesHtml = (m.patches || []).map((p, pi) => {
            let fullPreview = '';
            if (p.type === 'status_bundle') {
                if (p.ok && p.bundle) {
                    const varsTxt = (p.bundle.variables || []).map(v => `- ${v.key} (${v.type}): 初始=${v.initial} | ${v.desc || ''}`).join('\n');
                    fullPreview = `主题: ${p.bundle.theme || 'modern'} | 标签: <${p.bundle.tagName || 'status_panel'}>\n\n【变量列表】\n${varsTxt}\n\n【更新规则】\n${p.bundle.updateRules || ''}\n\n【初始示例】\n${p.bundle.sampleBlock || ''}`;
                } else {
                    fullPreview = `错误: ${p.error}\n\n原始内容:\n${p.raw || ''}`;
                }
            } else {
                const loreMeta = p.type === 'lore'
                    ? `[${p.constant ? '蓝灯常驻' : '绿灯触发'} | 深度 ${p.depth ?? 4} | 关键词: ${(p.keys || []).join(', ') || '无'}]\n\n`
                    : '';
                fullPreview = loreMeta + (p.content || '');
            }
            let pureLen = (p.content || '').length;
            let shortGreeting = false;
            if (p.type === 'greeting') {
                pureLen = (p.content || '').replace(/<[a-zA-Z0-9_-]+>[\s\S]*?<\/[a-zA-Z0-9_-]+>/g, '').trim().length;
                shortGreeting = pureLen < 1000;
            }
            const lenBadge = p.content
                ? (shortGreeting
                    ? ` <span class="cd-patch-meta" style="color:#fca5a5;">(仅${pureLen}字·不足1000字)</span>`
                    : ` <span class="cd-patch-meta">(${pureLen}字·可上下滑动)</span>`)
                : '';
            const actionBtn = (p.type === 'status_bundle' && !p.ok)
                ? `<button class="cd-btn cd-btn-danger cd-btn-sm" data-fix-json="${mi}:${pi}">让AI修复JSON</button>`
                : (shortGreeting
                    ? `<div class="cd-row" style="gap:4px;"><button class="cd-btn cd-btn-danger cd-btn-sm" data-expand-greeting="${mi}:${pi}">扩写至1000字+</button><button class="cd-btn cd-btn-primary cd-btn-sm" data-apply-patch="${mi}:${pi}">仍要入卡</button></div>`
                    : `<button class="cd-btn cd-btn-primary cd-btn-sm" data-apply-patch="${mi}:${pi}">一键入卡</button>`);
            return `<div class="cd-patch-card">
                <div class="cd-patch-head"><span>${esc(p.label)}${lenBadge}</span>${actionBtn}</div>
                <div class="cd-patch-preview">${esc(fullPreview)}</div>
            </div>`;
        }).join('');

        const applyAllBtn = (m.patches || []).length > 1
            ? `<div class="cd-row" style="margin-top:8px;"><button class="cd-btn cd-btn-success cd-btn-sm" data-apply-all="${mi}">⚡ 一键全部入卡 (${m.patches.length}项)</button></div>`
            : '';

        const fallbackBtn = (!m.pending && m.raw && !(m.patches || []).length && m.id !== 'welcome')
            ? `<div class="cd-row" style="margin-top:8px;">
                <button class="cd-btn cd-btn-sm" data-manual-to="${mi}:lore">存入世界书(蓝灯)</button>
                <button class="cd-btn cd-btn-sm" data-manual-to="${mi}:first_mes">存入开场白</button>
               </div>`
            : '';

        return `<div class="cd-msg cd-msg-ai">
            <div>${esc(m.displayText)}</div>
            ${patchesHtml ? `<div class="cd-patch-list">${patchesHtml}</div>` : ''}
            ${applyAllBtn}${fallbackBtn}
        </div>`;
    }).join('');

    list.scrollTop = list.scrollHeight;

    // 快捷技能条
    const skillsBar = document.getElementById('cd-skills-bar');
    if (skillsBar) {
        skillsBar.innerHTML = QUICK_SKILLS.map(s =>
            `<button class="cd-skill-pill ${activeSkillId === s.id ? 'cd-active' : ''}" data-skill="${s.id}">${esc(s.label)}</button>`
        ).join('');
    }
    const sendBtn = document.getElementById('cd-send-btn');
    if (sendBtn) sendBtn.disabled = isGenerating;
}

function renderCardPanel() {
    const card = getCard();
    const el = document.getElementById('cd-panel-card');
    if (!el) return;

    const greetTok = estimateTokens(card.first_mes);

    const altHtml = (card.alternate_greetings || []).map((g, i) => `
        <div class="cd-card" style="padding:10px;background:#0f172a;">
            <div class="cd-card-title">
                <span>多开场白 #${i + 1}</span>
                <button class="cd-btn cd-btn-danger cd-btn-sm" data-del-alt="${i}">删除</button>
            </div>
            <textarea class="cd-input" data-alt-idx="${i}">${esc(g)}</textarea>
        </div>
    `).join('');

    el.innerHTML = `
        <div class="cd-card">
            <div class="cd-card-title">
                <span>角色标识与封面（纯世界书模式，卡面留空）</span>
                <span class="cd-badge">开场白 ~${greetTok} Tok</span>
            </div>
            <div class="cd-row">
                ${card.avatarDataUrl ? `<img src="${card.avatarDataUrl}" style="width:56px;height:76px;object-fit:cover;border-radius:8px;border:1px solid rgba(255,255,255,0.2);">` : ''}
                <label class="cd-btn cd-btn-sm" style="cursor:pointer;">
                    🖼️ 选择封面图
                    <input type="file" id="cd-avatar-file" accept="image/*" style="display:none;">
                </label>
                <button class="cd-btn cd-btn-sm" data-insert-macro="{{char}}">插入 {{char}}</button>
                <button class="cd-btn cd-btn-sm" data-insert-macro="{{user}}">插入 {{user}}</button>
            </div>
            <label class="cd-label">角色名称
                <input type="text" data-card-field="name" value="${esc(card.name)}">
            </label>
            <label class="cd-label">标签 (逗号分隔)
                <input type="text" data-card-field="tags" value="${esc(card.tags)}">
            </label>
            <label class="cd-label">首条开场白 (First Message)
                <textarea class="cd-input" style="min-height:160px;" data-card-field="first_mes">${esc(card.first_mes)}</textarea>
            </label>
        </div>
        <div class="cd-card">
            <div class="cd-card-title">
                <span>多开场白 (${(card.alternate_greetings || []).length})</span>
                <button class="cd-btn cd-btn-primary cd-btn-sm" id="cd-add-alt">+ 新增开场白</button>
            </div>
            ${altHtml || '<div style="font-size:12px;color:#64748b;">暂无多开场白，可点击上方按钮或让导演 AI 生成</div>'}
        </div>
    `;
}

function renderLorePanel() {
    const card = getCard();
    const el = document.getElementById('cd-panel-lore');
    if (!el) return;

    const listHtml = (card.lorebook || []).map((item, i) => `
        <div class="cd-card">
            <div class="cd-card-title">
                <span>${item.constant ? '🔵 蓝灯常驻' : '🟢 绿灯触发'} · ${esc(item.title)}</span>
                <div class="cd-row">
                    <button class="cd-btn cd-btn-sm" data-toggle-lore-mode="${i}">${item.constant ? '切绿灯' : '切蓝灯'}</button>
                    <button class="cd-btn cd-btn-danger cd-btn-sm" data-del-lore="${i}">删</button>
                </div>
            </div>
            <label class="cd-label">条目标题
                <input type="text" data-lore-field="${i}:title" value="${esc(item.title)}">
            </label>
            <div class="cd-row">
                <label class="cd-label" style="flex:2;">触发关键词 (逗号分隔)
                    <input type="text" data-lore-field="${i}:keys" value="${esc((item.keys || []).join(', '))}">
                </label>
                <label class="cd-label" style="flex:1;">深度
                    <input type="number" data-lore-field="${i}:depth" value="${item.depth ?? 4}">
                </label>
            </div>
            <label class="cd-label">条目正文
                <textarea class="cd-input" data-lore-field="${i}:content">${esc(item.content)}</textarea>
            </label>
        </div>
    `).join('');

    const totalLoreTok = (card.lorebook || []).reduce((acc, item) => acc + estimateTokens(item.content), 0);

    el.innerHTML = `
        <div class="cd-row" style="justify-content:space-between;">
            <span style="font-size:13px;color:#94a3b8;">共 ${(card.lorebook || []).length} 条世界书 · ~${totalLoreTok} Tokens</span>
            <button class="cd-btn cd-btn-primary cd-btn-sm" id="cd-add-lore">+ 手动新增条目</button>
        </div>
        ${listHtml || '<div class="cd-card" style="color:#64748b;font-size:13px;">暂无世界书条目。在「导演」页输入角色或世界观要求，AI 写出的所有设定都会一键写入这里。</div>'}
    `;
}

function renderStatusPanel() {
    const card = getCard();
    const el = document.getElementById('cd-panel-status');
    if (!el) return;

    const sc = card.statusConfig;
    const activeRegex = (card.regex_scripts || [])[0] || null;
    const sample = card.statusSample || '';
    const validation = activeRegex ? validateAndPreviewRegex(activeRegex, sample) : null;

    const themeBtns = Object.entries(STATUS_THEMES).map(([key, t]) =>
        `<button class="cd-btn cd-btn-sm ${sc?.theme === key ? 'cd-btn-primary' : ''}" data-load-status-tpl="${key}">套用：${t.label}</button>`
    ).join('');

    let diagHtml = '<div style="font-size:12px;color:#64748b;">尚未配置状态栏。点上方模板一键初始化，或在「导演」页点【📊 好感/状态栏+正则】让 AI 定制。</div>';
    if (validation) {
        if (validation.ok) {
            diagHtml = `<div class="cd-diag-ok">✅ 正则语法与捕获校验全部通过！当前角色卡已绑定 ${card.regex_scripts.length} 条正则脚本。</div>`;
        } else {
            diagHtml = `<div class="cd-diag-err">❌ 校验未通过：${esc(validation.errors.join('；'))}
                <div style="margin-top:8px;">
                    <button class="cd-btn cd-btn-danger cd-btn-sm" id="cd-ai-fix-status">🤖 一键让 AI 根据报错修复</button>
                </div>
            </div>`;
        }
    }

    el.innerHTML = `
        <div class="cd-card">
            <div class="cd-card-title"><span>⚡ 快速初始化无错状态栏模板</span></div>
            <div class="cd-row">${themeBtns}</div>
            ${diagHtml}
        </div>
        ${validation?.matched ? `
        <div class="cd-card">
            <div class="cd-card-title"><span>📱 手机屏实时渲染预览</span></div>
            <div class="cd-sandbox">${validation.renderedHtml}</div>
        </div>` : ''}
        <div class="cd-card">
            <div class="cd-card-title">
                <span>🧪 示例状态块测试（修改后实时验证正则）</span>
                ${sc ? '<button class="cd-btn cd-btn-primary cd-btn-sm" id="cd-recompile-status">重新编译并同步开场白</button>' : ''}
            </div>
            <textarea class="cd-input" id="cd-status-sample" style="min-height:110px;font-family:monospace;font-size:12px;">${esc(sample)}</textarea>
            ${activeRegex ? `
            <label class="cd-label">当前绑定的 SillyTavern 正则 (findRegex)
                <input type="text" id="cd-regex-find" value="${esc(activeRegex.findRegex)}" style="font-family:monospace;font-size:12px;">
            </label>` : ''}
        </div>
    `;
}

function renderExportPanel() {
    const card = getCard();
    const el = document.getElementById('cd-panel-export');
    if (!el) return;

    const ctx = window.SillyTavern?.getContext?.();
    const activeCh = ctx?.characters?.[ctx?.characterId] || null;
    const targetAvatar = card.linkedAvatar || activeCh?.avatar || '';
    const targetName = card.linkedName || activeCh?.name || '';

    const draftOpts = state.cards.map(c =>
        `<option value="${c.id}" ${c.id === card.id ? 'selected' : ''}>${esc(c.name || '未命名')} (${(c.lorebook || []).length}条世界书)</option>`
    ).join('');

    el.innerHTML = `
        <div class="cd-card">
            <div class="cd-card-title"><span>🚀 一键入库 TauriTavern</span></div>
            <div style="font-size:12px;color:#94a3b8;line-height:1.5;">
                采用纯世界书架构（卡面留空），当前含 ${(card.lorebook || []).length} 条世界书与 ${(card.regex_scripts || []).length} 条正则。
            </div>
            ${targetAvatar ? `
            <button class="cd-btn cd-btn-primary" id="cd-overwrite-existing">
                🔄 覆盖更新原旧卡（${esc(targetName || targetAvatar)}）
            </button>` : `
            <div style="font-size:12px;color:#64748b;">提示：先在酒馆点开某张旧卡（或点下方“读取当前聊天角色”），即可出现「覆盖更新原旧卡」按钮。</div>`}
            <button class="cd-btn cd-btn-success" id="cd-direct-import">✨ 新建为一张新角色卡</button>
            <div class="cd-row">
                <button class="cd-btn" style="flex:1;" id="cd-export-png">下载 V2 PNG 卡</button>
                <button class="cd-btn" style="flex:1;" id="cd-export-json">导出 JSON</button>
            </div>
        </div>
        <div class="cd-card">
            <div class="cd-card-title"><span>📂 导入旧卡魔改 / 多草稿切换</span></div>
            <label class="cd-label">当前编辑草稿
                <select id="cd-draft-select">${draftOpts}</select>
            </label>
            <div class="cd-row">
                <button class="cd-btn cd-btn-sm" id="cd-new-draft">+ 新建空白卡</button>
                <button class="cd-btn cd-btn-sm" id="cd-import-active-char">📥 读取当前聊天角色</button>
                <label class="cd-btn cd-btn-sm" style="cursor:pointer;">
                    📁 导入本地 PNG/JSON
                    <input type="file" id="cd-import-file" accept=".png,.json,image/png,application/json" style="display:none;">
                </label>
            </div>
            <div class="cd-row">
                <button class="cd-btn cd-btn-danger cd-btn-sm" id="cd-clear-chat">清空导演闲聊</button>
                <button class="cd-btn cd-btn-danger cd-btn-sm" id="cd-del-draft">删除当前草稿</button>
            </div>
        </div>
        <div class="cd-card">
            <div class="cd-card-title"><span>⚙️ 生成链路设置</span></div>
            <label class="cd-label">调用模式
                <select id="cd-gen-mode">
                    <option value="quiet" ${state.genMode === 'quiet' ? 'selected' : ''}>沿用当前酒馆预设与 API（推荐）</option>
                    <option value="raw" ${state.genMode === 'raw' ? 'selected' : ''}>纯净直连模式 (generateRaw)</option>
                </select>
            </label>
        </div>
    `;
}

function renderAll() {
    const titleEl = document.getElementById('cd-header-card-name');
    if (titleEl) titleEl.textContent = getCard().name || '未命名角色';
    renderChatPanel();
    renderCardPanel();
    renderLorePanel();
    renderStatusPanel();
    renderExportPanel();
}

function switchTab(tab) {
    activeTab = tab;
    document.querySelectorAll('#cd-overlay .cd-panel').forEach(p => {
        p.classList.toggle('cd-active', p.dataset.panel === tab);
    });
    document.querySelectorAll('#cd-overlay .cd-tab').forEach(b => {
        b.classList.toggle('cd-active', b.dataset.tab === tab);
    });
    renderAll();
}

function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
        URL.revokeObjectURL(url);
        a.remove();
    }, 1000);
}

let lastFocusedTextarea = null;

function ensureOverlay() {
    if (document.getElementById('cd-overlay')) return;
    const div = document.createElement('div');
    div.id = 'cd-overlay';
    div.innerHTML = `
        <div class="cd-header">
            <div class="cd-title">
                <span>🎬</span>
                <span id="cd-header-card-name">导演写卡台</span>
                <span class="cd-badge">酒馆联动</span>
            </div>
            <button class="cd-icon-btn" id="cd-close-btn">✕ 返回酒馆</button>
        </div>
        <div class="cd-body">
            <div class="cd-panel cd-panel-chat cd-active" data-panel="chat">
                <div class="cd-chat-list" id="cd-chat-list"></div>
                <div class="cd-skills-bar" id="cd-skills-bar"></div>
                <div class="cd-composer">
                    <textarea id="cd-chat-input" rows="1" placeholder="输入写卡要求，或点上方快捷技能..."></textarea>
                    <button class="cd-send-btn" id="cd-send-btn">发送</button>
                </div>
            </div>
            <div class="cd-panel" data-panel="card" id="cd-panel-card"></div>
            <div class="cd-panel" data-panel="lore" id="cd-panel-lore"></div>
            <div class="cd-panel" data-panel="status" id="cd-panel-status"></div>
            <div class="cd-panel" data-panel="export" id="cd-panel-export"></div>
        </div>
        <div class="cd-tabbar">
            <button class="cd-tab cd-active" data-tab="chat"><span class="cd-tab-ico">💬</span><span>导演</span></button>
            <button class="cd-tab" data-tab="lore"><span class="cd-tab-ico">📚</span><span>世界书</span></button>
            <button class="cd-tab" data-tab="card"><span class="cd-tab-ico">🎬</span><span>开场白</span></button>
            <button class="cd-tab" data-tab="status"><span class="cd-tab-ico">📊</span><span>状态栏</span></button>
            <button class="cd-tab" data-tab="export"><span class="cd-tab-ico">🚀</span><span>入库</span></button>
        </div>
    `;
    document.body.appendChild(div);
    bindOverlayEvents(div);
}

function bindOverlayEvents(root) {
    root.addEventListener('focusin', (e) => {
        if (e.target.tagName === 'TEXTAREA') lastFocusedTextarea = e.target;
    });

    root.addEventListener('click', async (e) => {
        const btn = e.target.closest('button');
        if (!btn) return;
        const card = getCard();

        if (btn.id === 'cd-close-btn') {
            root.classList.remove('cd-open');
            return;
        }
        if (btn.dataset.tab) {
            switchTab(btn.dataset.tab);
            return;
        }
        if (btn.id === 'cd-send-btn') {
            handleSendMessage();
            return;
        }
        if (btn.dataset.revertTo !== undefined) {
            if (isGenerating) {
                toast('正在生成中，请等待本轮结束后再撤销', 'warning');
                return;
            }
            const mi = Number(btn.dataset.revertTo);
            const targetMsg = card.chat[mi];
            if (!targetMsg || targetMsg.role !== 'user') return;

            const restoredText = targetMsg.raw || targetMsg.displayText || '';
            const hasSnap = !!targetMsg.snapshot;
            if (hasSnap) {
                restoreCardCheckpoint(card, targetMsg.snapshot);
            }
            card.chat = card.chat.slice(0, mi);
            activeSkillId = targetMsg.skillId ?? null;
            saveState();
            renderAll();

            const inp = document.getElementById('cd-chat-input');
            if (inp) {
                const sk = QUICK_SKILLS.find(s => s.id === activeSkillId);
                inp.placeholder = sk ? sk.placeholder : '输入写卡要求，或点上方快捷技能...';
                inp.value = restoredText;
                inp.focus();
                inp.setSelectionRange(restoredText.length, restoredText.length);
            }
            toast(hasSnap
                ? '已撤销到此节点并恢复当时的世界书/开场白，内容已填入输入框'
                : '已撤回此条及后续对话，内容已填入输入框', 'info');
            return;
        }
        if (btn.dataset.skill) {
            activeSkillId = activeSkillId === btn.dataset.skill ? null : btn.dataset.skill;
            const sk = QUICK_SKILLS.find(s => s.id === activeSkillId);
            const inp = document.getElementById('cd-chat-input');
            if (inp) inp.placeholder = sk ? sk.placeholder : '输入写卡要求，或点上方快捷技能...';
            renderChatPanel();
            return;
        }
        if (btn.dataset.applyPatch) {
            const [mi, pi] = btn.dataset.applyPatch.split(':').map(Number);
            const patch = card.chat[mi]?.patches?.[pi];
            if (patch) applyPatch(patch);
            return;
        }
        if (btn.dataset.applyAll) {
            const mi = Number(btn.dataset.applyAll);
            const patches = card.chat[mi]?.patches || [];
            patches.forEach(p => { if (p.type !== 'status_bundle' || p.ok) applyPatch(p); });
            return;
        }
        if (btn.dataset.fixJson) {
            const [mi, pi] = btn.dataset.fixJson.split(':').map(Number);
            const patch = card.chat[mi]?.patches?.[pi];
            if (patch) {
                activeSkillId = 'statusbar';
                handleSendMessage(`刚才输出的 <cd_status_bundle> JSON 解析报错：${patch.error}。请严格重新输出一个合法的 <cd_status_bundle> JSON。`);
            }
            return;
        }
        if (btn.dataset.expandGreeting) {
            const [mi, pi] = btn.dataset.expandGreeting.split(':').map(Number);
            const patch = card.chat[mi]?.patches?.[pi];
            if (patch) {
                const pureLen = (patch.content || '').replace(/<[a-zA-Z0-9_-]+>[\s\S]*?<\/[a-zA-Z0-9_-]+>/g, '').trim().length;
                activeSkillId = 'greeting';
                handleSendMessage(`刚才写的开场白正文只有 ${pureLen} 字，未达到【不少于 1000 字】的硬性要求。请在保留原有剧情与氛围的基础上大幅扩充环境感官、角色神态微动作、心理活动与对话细节，重新输出一条【不少于 1100 字】的完整 <cd_greeting mode="${patch.mode || 'first'}">！`);
            }
            return;
        }
        if (btn.dataset.manualTo) {
            const [mi, field] = btn.dataset.manualTo.split(':');
            const raw = card.chat[Number(mi)]?.raw || '';
            if (raw) {
                if (field === 'lore') {
                    card.lorebook.push({
                        id: `lore_${Date.now()}`,
                        title: `AI设定条目 #${card.lorebook.length + 1}`,
                        keys: ['{{char}}'],
                        content: raw,
                        constant: true,
                        depth: 4,
                        enabled: true,
                    });
                    saveState();
                    toast('已将整条回复存入世界书（蓝灯常驻）', 'success');
                } else {
                    card[field] = raw;
                    saveState();
                    toast('已将整条回复存入首条开场白', 'success');
                }
                renderAll();
            }
            return;
        }
        if (btn.dataset.insertMacro) {
            const target = lastFocusedTextarea && root.contains(lastFocusedTextarea) ? lastFocusedTextarea : null;
            if (target) {
                const start = target.selectionStart ?? target.value.length;
                const end = target.selectionEnd ?? start;
                target.value = target.value.slice(0, start) + btn.dataset.insertMacro + target.value.slice(end);
                target.dispatchEvent(new Event('input', { bubbles: true }));
                target.focus();
            } else {
                toast('请先点一下要插入的文本框', 'info');
            }
            return;
        }
        if (btn.id === 'cd-add-alt') {
            card.alternate_greetings.push('');
            saveState();
            renderCardPanel();
            return;
        }
        if (btn.dataset.delAlt !== undefined) {
            card.alternate_greetings.splice(Number(btn.dataset.delAlt), 1);
            saveState();
            renderCardPanel();
            return;
        }
        if (btn.id === 'cd-add-lore') {
            card.lorebook.push({
                id: `lore_${Date.now()}`,
                title: '新世界书条目',
                keys: [],
                content: '',
                constant: false,
                depth: 4,
                enabled: true,
            });
            saveState();
            renderLorePanel();
            return;
        }
        if (btn.dataset.delLore !== undefined) {
            card.lorebook.splice(Number(btn.dataset.delLore), 1);
            saveState();
            renderLorePanel();
            return;
        }
        if (btn.dataset.toggleLoreMode !== undefined) {
            const item = card.lorebook[Number(btn.dataset.toggleLoreMode)];
            if (item) {
                item.constant = !item.constant;
                saveState();
                renderLorePanel();
            }
            return;
        }
        if (btn.dataset.loadStatusTpl) {
            const tpl = getPresetStatusTemplate(btn.dataset.loadStatusTpl);
            applyStatusBundleToCard(card, tpl, true);
            toast(`已套用【${STATUS_THEMES[btn.dataset.loadStatusTpl].label}】无错状态栏模板`, 'success');
            renderStatusPanel();
            return;
        }
        if (btn.id === 'cd-recompile-status' && card.statusConfig) {
            applyStatusBundleToCard(card, { ...card.statusConfig, sampleBlock: card.statusSample }, true);
            toast('已重新编译无错正则并同步开场白', 'success');
            renderStatusPanel();
            return;
        }
        if (btn.id === 'cd-ai-fix-status') {
            const activeRegex = (card.regex_scripts || [])[0];
            const val = validateAndPreviewRegex(activeRegex, card.statusSample || '');
            switchTab('chat');
            activeSkillId = 'statusbar';
            handleSendMessage(`状态栏正则测试失败，报错：${val.errors.join('；')}。\n当前示例文本：\n${card.statusSample}\n请重新输出一个键名与示例完全一致的 <cd_status_bundle> JSON。`);
            return;
        }
        if (btn.id === 'cd-overwrite-existing') {
            const ctx = window.SillyTavern?.getContext?.();
            const activeCh = ctx?.characters?.[ctx?.characterId] || null;
            const targetAvatar = card.linkedAvatar || activeCh?.avatar || '';
            const targetWorld = card.linkedWorld || activeCh?.data?.extensions?.world || '';
            if (!targetAvatar) {
                toast('未找到可覆盖的原角色卡，请先打开一张旧卡', 'warning');
                return;
            }
            btn.disabled = true;
            btn.textContent = '⏳ 正在覆盖原旧卡与世界书...';
            try {
                const res = await updateExistingCharacterInTavern(card, targetAvatar, targetWorld);
                card.linkedAvatar = targetAvatar;
                card.linkedName = card.name || activeCh?.name || '';
                card.linkedWorld = res.worldName;
                saveState();
                toast(`🎉 已原地覆盖更新「${card.linkedName}」及其绑定世界书「${res.worldName}」！`, 'success');
            } catch (err) {
                toast(`覆盖更新失败: ${err.message}`, 'error');
            } finally {
                btn.disabled = false;
                renderExportPanel();
            }
            return;
        }
        if (btn.id === 'cd-direct-import') {
            btn.disabled = true;
            btn.textContent = '⏳ 正在新建角色卡...';
            try {
                await importCardDirectlyToTavern(card, card.avatarDataUrl);
                toast(`🎉 已在酒馆中新建角色卡「${card.name}」！`, 'success');
            } catch (err) {
                toast(`新建失败(${err.message})，已自动转为下载 PNG`, 'warning');
                const blob = await encodeCardToPngBlob(card, card.avatarDataUrl);
                downloadBlob(blob, `${card.name || 'card'}.png`);
            } finally {
                btn.disabled = false;
                btn.textContent = '✨ 新建为一张新角色卡';
            }
            return;
        }
        if (btn.id === 'cd-export-png') {
            const blob = await encodeCardToPngBlob(card, card.avatarDataUrl);
            downloadBlob(blob, `${card.name || 'card'}.png`);
            toast('已导出标准 V2 PNG 角色卡', 'success');
            return;
        }
        if (btn.id === 'cd-export-json') {
            const v2 = buildCharaV2Json(card);
            downloadBlob(new Blob([JSON.stringify(v2, null, 2)], { type: 'application/json' }), `${card.name || 'card'}.json`);
            toast('已导出 V2 JSON 角色卡', 'success');
            return;
        }
        if (btn.id === 'cd-new-draft') {
            const nc = createEmptyCard(`新角色 ${state.cards.length + 1}`);
            state.cards.unshift(nc);
            state.activeCardId = nc.id;
            saveState();
            renderAll();
            toast('已新建空白草稿', 'success');
            return;
        }
        if (btn.id === 'cd-import-active-char') {
            const ctx = window.SillyTavern?.getContext?.();
            const ch = ctx?.characters?.[ctx?.characterId];
            if (!ch) {
                toast('当前未打开任何角色聊天，请先在酒馆点开一个角色', 'warning');
                return;
            }
            const imported = normalizeImportedCard(ch);
            const worldName = ch.data?.extensions?.world || '';
            if (worldName) {
                const externalEntries = await fetchWorldInfoByName(worldName);
                if (externalEntries.length) {
                    const existTitles = new Set(imported.lorebook.map(e => e.title));
                    externalEntries.forEach(e => {
                        if (!existTitles.has(e.title)) imported.lorebook.push(e);
                    });
                }
            }
            const nc = {
                ...createEmptyCard(imported.name),
                ...imported,
                linkedAvatar: ch.avatar || '',
                linkedName: ch.name || imported.name,
                linkedWorld: worldName,
            };
            state.cards.unshift(nc);
            state.activeCardId = nc.id;
            saveState();
            renderAll();
            toast(`已读取「${imported.name}」（共 ${nc.lorebook.length} 条世界书），改完可点「覆盖更新原旧卡」`, 'success');
            return;
        }
        if (btn.id === 'cd-clear-chat') {
            card.chat = card.chat.slice(0, 1);
            saveState();
            renderChatPanel();
            toast('已清空闲聊记录（卡面与世界书已保留）', 'info');
            return;
        }
        if (btn.id === 'cd-del-draft') {
            if (state.cards.length <= 1) {
                toast('至少保留一张草稿', 'warning');
                return;
            }
            state.cards = state.cards.filter(c => c.id !== card.id);
            state.activeCardId = state.cards[0].id;
            saveState();
            renderAll();
            toast('已删除草稿', 'info');
        }
    });
}

function bindInputEvents(root) {
    root.addEventListener('input', (e) => {
        const t = e.target;
        const card = getCard();

        if (t.dataset.cardField) {
            card[t.dataset.cardField] = t.value;
            if (t.dataset.cardField === 'name') {
                const hdr = document.getElementById('cd-header-card-name');
                if (hdr) hdr.textContent = t.value || '未命名角色';
            }
            saveState();
            return;
        }
        if (t.dataset.altIdx !== undefined) {
            card.alternate_greetings[Number(t.dataset.altIdx)] = t.value;
            saveState();
            return;
        }
        if (t.dataset.loreField) {
            const [idxStr, key] = t.dataset.loreField.split(':');
            const item = card.lorebook[Number(idxStr)];
            if (item) {
                if (key === 'keys') {
                    item.keys = t.value.split(/[,，、]+/).map(s => s.trim()).filter(Boolean);
                } else if (key === 'depth') {
                    item.depth = Number(t.value) || 4;
                } else {
                    item[key] = t.value;
                }
                saveState();
            }
            return;
        }
        if (t.id === 'cd-status-sample') {
            card.statusSample = t.value;
            saveState();
            const activeRegex = (card.regex_scripts || [])[0];
            if (activeRegex) {
                const sandbox = root.querySelector('.cd-sandbox');
                const val = validateAndPreviewRegex(activeRegex, t.value);
                if (sandbox && val.matched) sandbox.innerHTML = val.renderedHtml;
            }
            return;
        }
        if (t.id === 'cd-regex-find') {
            if (card.regex_scripts?.[0]) {
                card.regex_scripts[0].findRegex = t.value;
                saveState();
                renderStatusPanel();
            }
        }
    });

    root.addEventListener('change', async (e) => {
        const t = e.target;
        const card = getCard();

        if (t.id === 'cd-draft-select') {
            state.activeCardId = t.value;
            saveState();
            renderAll();
            return;
        }
        if (t.id === 'cd-gen-mode') {
            state.genMode = t.value;
            saveState();
            toast('已切换生成链路模式', 'info');
            return;
        }
        if (t.id === 'cd-avatar-file' && t.files?.[0]) {
            const reader = new FileReader();
            reader.onload = () => {
                card.avatarDataUrl = reader.result;
                saveState();
                renderCardPanel();
                toast('已更新角色封面图', 'success');
            };
            reader.readAsDataURL(t.files[0]);
            return;
        }
        if (t.id === 'cd-import-file' && t.files?.[0]) {
            try {
                const { card: imported, avatarDataUrl } = await decodeCardFile(t.files[0]);
                const nc = { ...createEmptyCard(imported.name), ...imported, avatarDataUrl: avatarDataUrl || '' };
                state.cards.unshift(nc);
                state.activeCardId = nc.id;
                saveState();
                renderAll();
                toast(`已导入角色卡「${imported.name}」`, 'success');
            } catch (err) {
                toast(`导入失败: ${err.message}`, 'error');
            }
            t.value = '';
        }
    });
}

function openWorkbench() {
    ensureOverlay();
    const overlay = document.getElementById('cd-overlay');
    if (overlay && !overlay.dataset.inputBound) {
        bindInputEvents(overlay);
        overlay.dataset.inputBound = '1';
    }
    renderAll();
    overlay.classList.add('cd-open');
}

function mountLauncher() {
    // 1. 最优先：直接挂载到聊天输入框正上方（#form_sheld 中 #send_form 之前），聊天页单手即点
    const sendForm = document.getElementById('send_form');
    if (sendForm && sendForm.parentElement && !document.getElementById('cd-chat-top-bar')) {
        const bar = document.createElement('div');
        bar.id = 'cd-chat-top-bar';
        bar.innerHTML = `<button type="button" id="cd-chat-top-btn">🎬 导演写卡台</button>`;
        bar.querySelector('#cd-chat-top-btn')?.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            openWorkbench();
        });
        sendForm.parentElement.insertBefore(bar, sendForm);
    }

    // 2. 备用入口：挂载到酒馆扩展菜单 (#extensionsMenu)
    const extMenu = document.getElementById('extensionsMenu');
    if (extMenu && !document.getElementById('cd-launch-btn')) {
        const item = document.createElement('div');
        item.id = 'cd-launch-btn';
        item.className = 'list-group-item flex-container flexGap5 interactable';
        item.innerHTML = `<i class="fa-solid fa-clapperboard"></i><span>导演写卡台</span>`;
        item.addEventListener('click', openWorkbench);
        extMenu.appendChild(item);
    }

    // 3. 备用入口：扩展设置面板 (#extensions_settings2)
    const extSettings = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
    if (extSettings && !document.getElementById('cd-settings-entry')) {
        const box = document.createElement('div');
        box.id = 'cd-settings-entry';
        box.className = 'inline-drawer';
        box.innerHTML = `
            <div class="inline-drawer-toggle inline-drawer-header">
                <b>🎬 导演写卡台 (Card Director)</b>
                <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
            </div>
            <div class="inline-drawer-content" style="padding:10px 0;">
                <button class="menu_button" id="cd-open-from-settings" style="width:100%;">🎬 打开手机写卡工作台</button>
            </div>
        `;
        extSettings.appendChild(box);
        box.querySelector('#cd-open-from-settings')?.addEventListener('click', openWorkbench);
    }
}

// 兼容 SillyTavern & TauriTavern 的启动时机，并监听 DOM 变化确保聊天框上方按钮常驻
function init() {
    mountLauncher();
    setTimeout(mountLauncher, 1000);
    setTimeout(mountLauncher, 3000);
    if (typeof MutationObserver !== 'undefined' && document.body) {
        const observer = new MutationObserver(() => {
            if (!document.getElementById('cd-chat-top-bar') && document.getElementById('send_form')) {
                mountLauncher();
            }
        });
        observer.observe(document.body, { childList: true, subtree: true });
    }
}

if (typeof jQuery !== 'undefined') {
    jQuery(init);
} else if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
} else {
    init();
}
