/**
 * 解析 AI 输出中的结构化写卡标签：
 * <cd_field name="...">...</cd_field>
 * <cd_greeting mode="first|alt">...</cd_greeting>
 * <cd_lore title="..." keys="..." mode="constant|selective" depth="4">...</cd_lore>
 * <cd_status_bundle>{...json...}</cd_status_bundle>
 */

const FIELD_LABELS = {
    name: '角色名',
    tags: '标签',
};

const AUTO_LORE_TITLES = {
    description: '角色基础设定',
    personality: '角色性格设定',
    scenario: '背景与场景设定',
    system_prompt: '系统规则提示',
    post_history_instructions: '后置强化指令',
    creator_notes: '创作备注',
};

function parseAttrs(attrStr) {
    const attrs = {};
    const re = /([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let m;
    while ((m = re.exec(attrStr)) !== null) {
        attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? '';
    }
    return attrs;
}

function tryParseJsonLoose(raw) {
    let cleaned = raw.trim();
    const fence = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence) cleaned = fence[1].trim();
    try {
        return { ok: true, data: JSON.parse(cleaned) };
    } catch (err) {
        // 尝试截取最外层 { ... }
        const first = cleaned.indexOf('{');
        const last = cleaned.lastIndexOf('}');
        if (first !== -1 && last > first) {
            try {
                return { ok: true, data: JSON.parse(cleaned.slice(first, last + 1)) };
            } catch (err2) {
                return { ok: false, error: err2.message, raw: cleaned };
            }
        }
        return { ok: false, error: err.message, raw: cleaned };
    }
}

export function parseAIResponse(rawText) {
    const text = String(rawText || '');
    const patches = [];

    // 1. <cd_field>：仅 name / tags 写入基础信息，其余设定自动转为世界书蓝灯条目
    const fieldRe = /<cd_field\b([^>]*)>([\s\S]*?)<\/cd_field>/gi;
    let m;
    while ((m = fieldRe.exec(text)) !== null) {
        const attrs = parseAttrs(m[1]);
        const fieldName = (attrs.name || 'description').trim().toLowerCase();
        const content = m[2].trim();
        if (!content) continue;
        if (fieldName === 'name' || fieldName === 'tags') {
            patches.push({
                type: 'field',
                fieldName,
                label: FIELD_LABELS[fieldName] || fieldName,
                content,
            });
        } else {
            const title = AUTO_LORE_TITLES[fieldName] || `角色设定-${fieldName}`;
            patches.push({
                type: 'lore',
                title,
                keys: ['{{char}}'],
                constant: true,
                depth: 4,
                label: `世界书：${title} (蓝灯)`,
                content,
            });
        }
    }

    // 2. <cd_greeting>
    const greetRe = /<cd_greeting\b([^>]*)>([\s\S]*?)<\/cd_greeting>/gi;
    while ((m = greetRe.exec(text)) !== null) {
        const attrs = parseAttrs(m[1]);
        const mode = (attrs.mode || 'first').toLowerCase() === 'alt' ? 'alt' : 'first';
        const content = m[2].trim();
        if (!content) continue;
        patches.push({
            type: 'greeting',
            mode,
            label: mode === 'first' ? '首条开场白 (覆盖)' : '多开场白 (追加)',
            content,
        });
    }

    // 3. <cd_lore>
    const loreRe = /<cd_lore\b([^>]*)>([\s\S]*?)<\/cd_lore>/gi;
    while ((m = loreRe.exec(text)) !== null) {
        const attrs = parseAttrs(m[1]);
        const title = (attrs.title || '未命名条目').trim();
        const keys = (attrs.keys || '')
            .split(/[,，、|]+/)
            .map(s => s.trim())
            .filter(Boolean);
        const constant = (attrs.mode || 'selective').toLowerCase() === 'constant';
        const depth = Number.isFinite(Number(attrs.depth)) ? Number(attrs.depth) : 4;
        const content = m[2].trim();
        if (!content) continue;
        patches.push({
            type: 'lore',
            title,
            keys,
            constant,
            depth,
            label: `世界书：${title} (${constant ? '蓝灯' : '绿灯'})`,
            content,
        });
    }

    // 4. <cd_status_bundle>
    const statusRe = /<cd_status_bundle\b[^>]*>([\s\S]*?)<\/cd_status_bundle>/gi;
    while ((m = statusRe.exec(text)) !== null) {
        const parsed = tryParseJsonLoose(m[1]);
        patches.push({
            type: 'status_bundle',
            ok: parsed.ok,
            bundle: parsed.ok ? parsed.data : null,
            error: parsed.ok ? null : parsed.error,
            raw: m[1].trim(),
            label: parsed.ok
                ? `状态栏+正则套装：${parsed.data.title || parsed.data.tagName || '自定义状态栏'}`
                : '状态栏 JSON 解析失败（可点修复）',
        });
    }

    // 去除已解析的 XML 块，留下给用户看的纯说明文本
    const displayText = text
        .replace(fieldRe, '')
        .replace(greetRe, '')
        .replace(loreRe, '')
        .replace(statusRe, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim();

    return { patches, displayText };
}

export function estimateTokens(str) {
    if (!str) return 0;
    const text = String(str);
    // 粗略估算：中文约 1 字 ~ 1.5 token，英文约 4 字符 ~ 1 token
    const cjk = (text.match(/[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/g) || []).length;
    const other = text.length - cjk;
    return Math.ceil(cjk * 1.45 + other * 0.3);
}
