/**
 * 角色卡 V2/V3 PNG 读写器 + SillyTavern / TauriTavern 原生直存桥接
 */

// 预计算 CRC32 表
const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) {
            c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        }
        t[n] = c >>> 0;
    }
    return t;
})();

function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
        c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
}

function utf8ToBase64(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
}

function base64ToUtf8(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
}

function makeTextChunk(keyword, text) {
    const kwBytes = new TextEncoder().encode(keyword);
    const textBytes = new TextEncoder().encode(text);
    const dataLen = kwBytes.length + 1 + textBytes.length;
    const chunk = new Uint8Array(12 + dataLen);
    const dv = new DataView(chunk.buffer);
    dv.setUint32(0, dataLen, false);
    chunk.set([116, 69, 88, 116], 4); // "tEXt"
    chunk.set(kwBytes, 8);
    chunk[8 + kwBytes.length] = 0;
    chunk.set(textBytes, 8 + kwBytes.length + 1);
    const crcVal = crc32(chunk.subarray(4, 8 + dataLen));
    dv.setUint32(8 + dataLen, crcVal, false);
    return chunk;
}

/**
 * 将工作台数据转换为标准 SillyTavern V2 角色卡 JSON
 */
export function buildCharaV2Json(card) {
    const now = Date.now();
    const entries = (card.lorebook || []).map((item, idx) => ({
        id: idx,
        keys: Array.isArray(item.keys) ? item.keys : [],
        secondary_keys: [],
        comment: item.title || `条目 ${idx + 1}`,
        content: item.content || '',
        constant: !!item.constant,
        selective: !item.constant,
        insertion_order: item.order ?? (100 - idx),
        enabled: item.enabled !== false,
        position: item.position || 'after_char',
        extensions: {
            position: item.stPosition ?? 4, // 4 = @D (按深度插入)
            depth: Number.isFinite(Number(item.depth)) ? Number(item.depth) : 4,
            role: item.role ?? 0,
            selectiveLogic: 0,
            probability: 100,
            useProbability: true,
        },
    }));

    const character_book = entries.length ? {
        name: `${card.name || '角色'}的世界书`,
        description: '',
        scan_depth: 4,
        token_budget: 2048,
        recursive_scanning: false,
        extensions: {},
        entries,
    } : undefined;

    const tags = Array.isArray(card.tags)
        ? card.tags
        : String(card.tags || '').split(/[,，\s]+/).map(s => s.trim()).filter(Boolean);

    const data = {
        name: card.name || '未命名角色',
        description: card.description || '',
        personality: card.personality || '',
        scenario: card.scenario || '',
        first_mes: card.first_mes || '',
        mes_example: card.mes_example || '',
        creator_notes: card.creator_notes || '由「导演写卡台」生成',
        system_prompt: card.system_prompt || '',
        post_history_instructions: card.post_history_instructions || '',
        alternate_greetings: (card.alternate_greetings || []).filter(Boolean),
        tags,
        creator: 'CardDirector',
        character_version: '1.0',
        extensions: {
            regex_scripts: Array.isArray(card.regex_scripts) ? card.regex_scripts : [],
        },
    };
    if (character_book) data.character_book = character_book;

    return {
        spec: 'chara_card_v2',
        spec_version: '2.0',
        name: data.name,
        description: data.description,
        personality: data.personality,
        scenario: data.scenario,
        first_mes: data.first_mes,
        mes_example: data.mes_example,
        create_date: new Date(now).toISOString(),
        data,
    };
}

/**
 * 若用户未上传封面图，用 Canvas 自动生成一张简洁角色封面 PNG
 */
export async function generateDefaultAvatarPng(name = '角色卡') {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 768;
    const ctx = canvas.getContext('2d');
    const grad = ctx.createLinearGradient(0, 0, 512, 768);
    grad.addColorStop(0, '#1e1b4b');
    grad.addColorStop(0.5, '#312e81');
    grad.addColorStop(1, '#0f172a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 768);

    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 4;
    ctx.strokeRect(24, 24, 464, 720);

    ctx.fillStyle = '#e2e8f0';
    ctx.font = 'bold 42px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(String(name || '角色卡').slice(0, 12), 256, 390);
    ctx.fillStyle = 'rgba(226,232,240,0.6)';
    ctx.font = '20px sans-serif';
    ctx.fillText('Card Director · TauriTavern', 256, 445);

    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    return new Uint8Array(await blob.arrayBuffer());
}

/**
 * 将角色卡 JSON 写入 PNG 的 chara tEXt 块
 */
export async function encodeCardToPngBlob(card, avatarDataUrl) {
    let pngBytes;
    if (avatarDataUrl) {
        const res = await fetch(avatarDataUrl);
        const blob = await res.blob();
        if (blob.type === 'image/png') {
            pngBytes = new Uint8Array(await blob.arrayBuffer());
        } else {
            // 转为 PNG
            const bmp = await createImageBitmap(blob);
            const canvas = document.createElement('canvas');
            canvas.width = bmp.width;
            canvas.height = bmp.height;
            canvas.getContext('2d').drawImage(bmp, 0, 0);
            const pBlob = await new Promise(r => canvas.toBlob(r, 'image/png'));
            pngBytes = new Uint8Array(await pBlob.arrayBuffer());
        }
    } else {
        pngBytes = await generateDefaultAvatarPng(card.name);
    }

    const v2 = buildCharaV2Json(card);
    const b64 = utf8ToBase64(JSON.stringify(v2));
    const charaChunk = makeTextChunk('chara', b64);

    // 解析原 PNG 块，移除旧的 chara / ccv3 块并在 IEND 前插入新块
    const outParts = [pngBytes.subarray(0, 8)];
    const dv = new DataView(pngBytes.buffer, pngBytes.byteOffset, pngBytes.byteLength);
    let offset = 8;
    let inserted = false;
    while (offset + 12 <= pngBytes.length) {
        const len = dv.getUint32(offset, false);
        const type = String.fromCharCode(
            pngBytes[offset + 4], pngBytes[offset + 5], pngBytes[offset + 6], pngBytes[offset + 7]
        );
        const chunkEnd = offset + 12 + len;
        if (chunkEnd > pngBytes.length) break;

        let skip = false;
        if (type === 'tEXt') {
            let nullIdx = offset + 8;
            while (nullIdx < offset + 8 + len && pngBytes[nullIdx] !== 0) nullIdx++;
            const kw = new TextDecoder().decode(pngBytes.subarray(offset + 8, nullIdx));
            if (kw === 'chara' || kw === 'ccv3') skip = true;
        }
        if (type === 'IEND' && !inserted) {
            outParts.push(charaChunk);
            inserted = true;
        }
        if (!skip) outParts.push(pngBytes.subarray(offset, chunkEnd));
        offset = chunkEnd;
    }
    if (!inserted) outParts.push(charaChunk);

    return new Blob(outParts, { type: 'image/png' });
}

/**
 * 从 PNG / JSON 文件解包角色卡数据
 */
export async function decodeCardFile(file) {
    if (file.name.toLowerCase().endsWith('.json') || file.type === 'application/json') {
        const raw = JSON.parse(await file.text());
        return { card: normalizeImportedCard(raw), avatarDataUrl: null };
    }
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const dv = new DataView(buf);
    let offset = 8;
    let charaJson = null;
    while (offset + 12 <= bytes.length) {
        const len = dv.getUint32(offset, false);
        const type = String.fromCharCode(
            bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]
        );
        if (type === 'tEXt') {
            let nullIdx = offset + 8;
            while (nullIdx < offset + 8 + len && bytes[nullIdx] !== 0) nullIdx++;
            const kw = new TextDecoder().decode(bytes.subarray(offset + 8, nullIdx));
            if (kw === 'ccv3' || (kw === 'chara' && !charaJson)) {
                const b64 = new TextDecoder().decode(bytes.subarray(nullIdx + 1, offset + 8 + len));
                charaJson = JSON.parse(base64ToUtf8(b64));
            }
        }
        offset += 12 + len;
    }
    if (!charaJson) throw new Error('未在 PNG 中找到 chara / ccv3 角色卡数据');

    const avatarDataUrl = await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.readAsDataURL(file);
    });
    return { card: normalizeImportedCard(charaJson), avatarDataUrl };
}

export function normalizeImportedCard(raw) {
    const d = raw?.data || raw || {};
    const bookEntries = d.character_book?.entries || [];
    const arr = Array.isArray(bookEntries) ? bookEntries : Object.values(bookEntries);
    const lorebook = arr.map((e, i) => ({
        id: `lore_${Date.now()}_${i}`,
        title: e.comment || e.name || `条目 ${i + 1}`,
        keys: Array.isArray(e.keys) ? e.keys : (Array.isArray(e.key) ? e.key : []),
        content: e.content || '',
        constant: !!e.constant,
        depth: e.extensions?.depth ?? e.depth ?? 4,
        enabled: e.enabled !== false && !e.disable,
    }));
    // 将旧卡卡面中的人设/性格/场景自动迁入世界书蓝灯条目，保持纯世界书架构
    const legacyFields = [
        ['原卡面-角色人设', d.description || raw.description || ''],
        ['原卡面-性格摘要', d.personality || raw.personality || ''],
        ['原卡面-背景场景', d.scenario || raw.scenario || ''],
    ];
    for (const [title, content] of legacyFields) {
        if (String(content).trim()) {
            lorebook.unshift({
                id: `lore_legacy_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                title,
                keys: ['{{char}}'],
                content: String(content).trim(),
                constant: true,
                depth: 4,
                enabled: true,
            });
        }
    }
    return {
        name: d.name || raw.name || '未命名角色',
        description: '',
        personality: '',
        scenario: '',
        first_mes: d.first_mes || raw.first_mes || '',
        mes_example: '',
        system_prompt: '',
        post_history_instructions: '',
        creator_notes: d.creator_notes || '',
        alternate_greetings: Array.isArray(d.alternate_greetings) ? d.alternate_greetings : [],
        tags: Array.isArray(d.tags) ? d.tags.join(', ') : String(d.tags || ''),
        lorebook,
        regex_scripts: Array.isArray(d.extensions?.regex_scripts) ? d.extensions.regex_scripts : [],
    };
}

/**
 * 直接将当前卡片导入到 TauriTavern / SillyTavern 角色库（含世界书与正则）
 */
export async function importCardDirectlyToTavern(card, avatarDataUrl) {
    const pngBlob = await encodeCardToPngBlob(card, avatarDataUrl);
    const safeName = (card.name || 'card').replace(/[\\/:*?"<>|]/g, '_');
    const file = new File([pngBlob], `${safeName}.png`, { type: 'image/png' });

    const formData = new FormData();
    formData.append('avatar', file);
    formData.append('file_type', 'png');

    const ctx = window.SillyTavern?.getContext?.();
    const headers = typeof ctx?.getRequestHeaders === 'function'
        ? ctx.getRequestHeaders({ omitContentType: true })
        : {};

    const resp = await fetch('/api/characters/import', {
        method: 'POST',
        headers,
        body: formData,
    });
    if (!resp.ok) {
        const errText = await resp.text().catch(() => resp.statusText);
        throw new Error(`酒馆接口返回 ${resp.status}: ${errText}`);
    }
    if (typeof ctx?.getCharacters === 'function') {
        await ctx.getCharacters();
    }
    return await resp.json().catch(() => ({ ok: true }));
}

/**
 * 读取酒馆中某个独立世界书（用于读取旧卡已绑定的世界书）
 */
export async function fetchWorldInfoByName(worldName) {
    if (!worldName) return [];
    const ctx = window.SillyTavern?.getContext?.();
    const headers = typeof ctx?.getRequestHeaders === 'function'
        ? ctx.getRequestHeaders()
        : { 'Content-Type': 'application/json' };
    try {
        const resp = await fetch('/api/worldinfo/get', {
            method: 'POST',
            headers,
            body: JSON.stringify({ name: worldName }),
        });
        if (!resp.ok) return [];
        const json = await resp.json();
        const rawEntries = json?.entries ? Object.values(json.entries) : [];
        return rawEntries.map((e, i) => ({
            id: `lore_wi_${Date.now()}_${i}`,
            title: e.comment || e.name || `条目 ${i + 1}`,
            keys: Array.isArray(e.key) ? e.key : (Array.isArray(e.keys) ? e.keys : []),
            content: e.content || '',
            constant: !!e.constant,
            depth: e.depth ?? 4,
            enabled: !e.disable,
        }));
    } catch {
        return [];
    }
}

/**
 * 原地覆盖更新酒馆中已有的旧角色卡（同步更新开场白、多开场白、正则以及绑定的世界书）
 */
export async function updateExistingCharacterInTavern(card, targetAvatar, targetWorldName = '') {
    if (!targetAvatar) throw new Error('未指定要覆盖的原角色文件 (avatar)');
    const ctx = window.SillyTavern?.getContext?.();
    const headers = typeof ctx?.getRequestHeaders === 'function'
        ? ctx.getRequestHeaders()
        : { 'Content-Type': 'application/json' };

    const v2 = buildCharaV2Json(card);
    const worldName = targetWorldName || `${card.name || '角色'}的世界书`;

    // 1. 同步写入/更新该角色绑定的独立世界书文件（确保酒馆聊天立刻生效）
    const wiEntries = {};
    (card.lorebook || []).forEach((item, idx) => {
        wiEntries[String(idx)] = {
            uid: idx,
            key: Array.isArray(item.keys) ? item.keys : [],
            keysecondary: [],
            comment: item.title || `条目 ${idx + 1}`,
            content: item.content || '',
            constant: !!item.constant,
            vectorized: false,
            selective: !item.constant,
            selectiveLogic: 0,
            addMemo: true,
            order: item.order ?? (100 - idx),
            position: item.stPosition ?? 4,
            disable: item.enabled === false,
            excludeRecursion: false,
            preventRecursion: false,
            delayUntilRecursion: false,
            probability: 100,
            useProbability: true,
            depth: Number.isFinite(Number(item.depth)) ? Number(item.depth) : 4,
            role: item.role ?? 0,
            group: '',
        };
    });

    const wiResp = await fetch('/api/worldinfo/edit', {
        method: 'POST',
        headers,
        body: JSON.stringify({
            name: worldName,
            data: { entries: wiEntries },
        }),
    });
    if (!wiResp.ok) {
        const errT = await wiResp.text().catch(() => wiResp.statusText);
        throw new Error(`更新绑定世界书失败 (${wiResp.status}): ${errT}`);
    }

    // 2. 使用 merge-attributes 原地更新原角色卡（不新建副本）
    const mergePayload = {
        avatar: targetAvatar,
        name: v2.data.name,
        description: '',
        personality: '',
        scenario: '',
        first_mes: v2.data.first_mes,
        tags: v2.data.tags,
        data: {
            name: v2.data.name,
            description: '',
            personality: '',
            scenario: '',
            first_mes: v2.data.first_mes,
            alternate_greetings: v2.data.alternate_greetings,
            tags: v2.data.tags,
            character_book: v2.data.character_book,
            extensions: {
                world: worldName,
                regex_scripts: v2.data.extensions.regex_scripts,
            },
        },
    };

    const resp = await fetch('/api/characters/merge-attributes', {
        method: 'POST',
        headers,
        body: JSON.stringify(mergePayload),
    });
    if (!resp.ok) {
        const errText = await resp.text().catch(() => resp.statusText);
        throw new Error(`覆盖更新角色卡失败 (${resp.status}): ${errText}`);
    }

    if (typeof ctx?.getCharacters === 'function') {
        await ctx.getCharacters();
    }
    return { ok: true, worldName, targetAvatar };
}
