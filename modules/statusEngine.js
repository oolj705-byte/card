/**
 * 可变数值系统 + 无错 SillyTavern 正则编译器 + 实时校验沙盒
 * 专门解决传统写卡预设写好感度/状态栏/正则几乎必错的痛点：
 * 1. 兼容中英文冒号、可选加粗 **键**、CRLF/LF 换行，防止模型微调格式导致正则失效
 * 2. 确定性编译标准 SillyTavern regex_scripts，不依赖 AI 手写复杂转义
 * 3. 自动配套生成「世界书蓝灯更新规则」+「开场白初始状态块」
 * 4. 内置真实 JS RegExp 测试与手机屏 HTML/CSS 沙盒预览
 */

function escapeRegex(str) {
    return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function escapeHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

const THEMES = {
    modern: {
        label: '现代霓虹',
        wrap: 'background:linear-gradient(135deg,#0f172a 0%,#1e293b 100%);border:1px solid rgba(148,163,184,0.28);border-radius:14px;padding:12px 14px;margin:10px 0;color:#e2e8f0;font-size:13px;box-shadow:0 6px 20px rgba(0,0,0,0.28);',
        head: 'display:flex;align-items:center;justify-content:space-between;padding-bottom:8px;margin-bottom:8px;border-bottom:1px solid rgba(148,163,184,0.2);font-weight:700;color:#38bdf8;font-size:14px;',
        barTrack: 'width:100%;height:8px;background:rgba(15,23,42,0.8);border-radius:99px;overflow:hidden;margin-top:4px;',
        barFill: 'height:100%;background:linear-gradient(90deg,#ec4899,#8b5cf6,#38bdf8);border-radius:99px;',
        badge: 'display:inline-block;padding:2px 8px;border-radius:99px;background:rgba(56,189,248,0.18);border:1px solid rgba(56,189,248,0.45);color:#7dd3fc;font-size:12px;',
        row: 'display:flex;justify-content:space-between;align-items:baseline;gap:8px;padding:4px 0;border-bottom:1px dashed rgba(148,163,184,0.12);',
        key: 'color:#94a3b8;font-size:12px;flex-shrink:0;',
        val: 'color:#f1f5f9;font-weight:500;text-align:right;word-break:break-word;',
    },
    guofeng: {
        label: '古风卷轴',
        wrap: 'background:linear-gradient(180deg,#1c1917 0%,#292524 100%);border:1px solid rgba(217,119,6,0.45);border-radius:10px;padding:12px 14px;margin:10px 0;color:#f5f5f4;font-size:13px;box-shadow:0 4px 16px rgba(0,0,0,0.35);',
        head: 'display:flex;align-items:center;justify-content:space-between;padding-bottom:8px;margin-bottom:8px;border-bottom:1px solid rgba(217,119,6,0.35);font-weight:700;color:#fbbf24;letter-spacing:2px;font-size:14px;',
        barTrack: 'width:100%;height:7px;background:rgba(12,10,9,0.75);border-radius:4px;overflow:hidden;margin-top:4px;border:1px solid rgba(217,119,6,0.3);',
        barFill: 'height:100%;background:linear-gradient(90deg,#b45309,#f59e0b,#fde68a);',
        badge: 'display:inline-block;padding:2px 8px;border-radius:4px;background:rgba(217,119,6,0.2);border:1px solid rgba(251,191,36,0.5);color:#fde68a;font-size:12px;',
        row: 'display:flex;justify-content:space-between;align-items:baseline;gap:8px;padding:4px 0;border-bottom:1px dashed rgba(217,119,6,0.18);',
        key: 'color:#d6d3d1;font-size:12px;flex-shrink:0;',
        val: 'color:#fef3c7;font-weight:500;text-align:right;word-break:break-word;',
    },
    rpg: {
        label: '赛博RPG',
        wrap: 'background:#090d16;border:1px solid #22d3ee;border-radius:8px;padding:12px 14px;margin:10px 0;color:#cffafe;font-size:13px;font-family:monospace;box-shadow:0 0 14px rgba(34,211,238,0.18);',
        head: 'display:flex;align-items:center;justify-content:space-between;padding-bottom:8px;margin-bottom:8px;border-bottom:1px solid rgba(34,211,238,0.35);font-weight:700;color:#22d3ee;font-size:13px;',
        barTrack: 'width:100%;height:8px;background:#162032;border-radius:2px;overflow:hidden;margin-top:4px;',
        barFill: 'height:100%;background:linear-gradient(90deg,#06b6d4,#a855f7);',
        badge: 'display:inline-block;padding:2px 8px;border-radius:3px;background:rgba(168,85,247,0.25);border:1px solid #c084fc;color:#e9d5ff;font-size:12px;',
        row: 'display:flex;justify-content:space-between;align-items:baseline;gap:8px;padding:4px 0;border-bottom:1px dotted rgba(34,211,238,0.2);',
        key: 'color:#67e8f9;font-size:12px;flex-shrink:0;',
        val: 'color:#f8fafc;text-align:right;word-break:break-word;',
    },
};

export const STATUS_THEMES = THEMES;

export function getPresetStatusTemplate(theme = 'modern') {
    return {
        tagName: 'status_panel',
        theme,
        title: '角色状态面板',
        variables: [
            { key: '好感度', type: 'bar', initial: '20/100', delta: '+0', min: 0, max: 100, desc: '0-30冷淡，31-60缓和，61-85暧昧，86-100深爱；单次变动-10到+10' },
            { key: '当前阶段', type: 'badge', initial: '初识', desc: '随好感度区间自动切换阶段名' },
            { key: '心情', type: 'text', initial: '平静', desc: '角色当下的真实情绪' },
            { key: '衣着', type: 'text', initial: '日常便服', desc: '当前穿着与状态变化' },
            { key: '位置', type: 'text', initial: '客厅', desc: '当前所在地点与时间' },
        ],
        updateRules: '每次回复末尾必须输出 <status_panel> 状态块，严格保持键名一致。根据本轮互动自然增减好感度（单次变化不超过 ±10），并同步更新当前阶段、心情、衣着和位置。',
    };
}

/**
 * 生成严格符合契约的初始状态块（可直接追加到开场白末尾）
 */
export function buildInitialStatusBlock(bundle) {
    const tag = (bundle.tagName || 'status_panel').replace(/[^a-zA-Z0-9_-]/g, '') || 'status_panel';
    const lines = (bundle.variables || []).map(v => {
        if (v.type === 'bar') {
            const init = v.initial || '20/100';
            const delta = v.delta ? ` (${v.delta})` : ' (+0)';
            return init.includes('(') ? `${v.key}: ${init}` : `${v.key}: ${init}${delta}`;
        }
        return `${v.key}: ${v.initial || '未知'}`;
    });
    return `<${tag}>\n${lines.join('\n')}\n</${tag}>`;
}

/**
 * 自动生成配套的「世界书蓝灯常驻规则条目」，确保扮演 AI 稳定追踪并更新变量
 */
export function buildStatusRuleLoreEntry(bundle) {
    const tag = (bundle.tagName || 'status_panel').replace(/[^a-zA-Z0-9_-]/g, '') || 'status_panel';
    const sample = bundle.sampleBlock?.trim() || buildInitialStatusBlock(bundle);
    const varSpec = (bundle.variables || [])
        .map(v => `- ${v.key}（初始：${v.initial || ''}）：${v.desc || '随剧情自然更新'}`)
        .join('\n');

    const content = [
        `[系统强制规则：状态栏与可变数值追踪]`,
        `每次回复的最末尾，必须严格输出一个 <${tag}>...</${tag}> 状态块，不可省略、不可更改键名顺序、不可放入代码块中。`,
        ``,
        `变量定义与范围：`,
        varSpec,
        ``,
        `数值更新准则：`,
        bundle.updateRules || '根据本轮剧情发展如实更新每一项数值与状态，好感度单次增减需符合人物性格与逻辑。',
        ``,
        `严格输出格式示例：`,
        sample,
    ].join('\n');

    return {
        id: `lore_status_rules_${tag}`,
        title: `⚙️ 状态栏与数值更新规则 (${tag})`,
        keys: [tag, '状态栏'],
        content,
        constant: true,
        depth: 1,
        stPosition: 4,
        enabled: true,
    };
}

/**
 * 确定性编译 SillyTavern 正则脚本（100% 匹配对应状态块，杜绝 AI 手写正则语法报错）
 */
export function compileStatusBundle(bundle) {
    const tag = (bundle.tagName || 'status_panel').replace(/[^a-zA-Z0-9_-]/g, '') || 'status_panel';
    const theme = THEMES[bundle.theme] || THEMES.modern;
    const vars = Array.isArray(bundle.variables) ? bundle.variables : [];
    const title = escapeHtml(bundle.title || '角色状态面板');

    const regexLines = [];
    const htmlRows = [];
    let groupIdx = 1;

    for (const v of vars) {
        const safeKeyRegex = escapeRegex(v.key);
        const safeKeyHtml = escapeHtml(v.key);
        if (v.type === 'bar') {
            // 兼容: 好感度: 35/100 (+5) 或 **好感度**：35
            regexLines.push(`\\*{0,2}${safeKeyRegex}\\*{0,2}\\s*[:：]\\s*(\\d+)(?:\\s*\\/\\s*(\\d+))?([^\\n<]*)`);
            const gVal = `$${groupIdx++}`;
            const gMax = `$${groupIdx++}`;
            const gExtra = `$${groupIdx++}`;
            htmlRows.push(
                `<div style="margin:6px 0;">` +
                `<div style="display:flex;justify-content:space-between;align-items:center;">` +
                `<span style="${theme.key}">${safeKeyHtml}</span>` +
                `<span style="${theme.val}">${gVal}/${gMax} ${gExtra}</span>` +
                `</div>` +
                `<div style="${theme.barTrack}"><div style="${theme.barFill}width:${gVal}%;max-width:100%;"></div></div>` +
                `</div>`
            );
        } else if (v.type === 'badge') {
            regexLines.push(`\\*{0,2}${safeKeyRegex}\\*{0,2}\\s*[:：]\\s*([^\\n<]+)`);
            const gVal = `$${groupIdx++}`;
            htmlRows.push(
                `<div style="${theme.row}">` +
                `<span style="${theme.key}">${safeKeyHtml}</span>` +
                `<span style="${theme.badge}">${gVal}</span>` +
                `</div>`
            );
        } else {
            regexLines.push(`\\*{0,2}${safeKeyRegex}\\*{0,2}\\s*[:：]\\s*([^\\n<]+)`);
            const gVal = `$${groupIdx++}`;
            htmlRows.push(
                `<div style="${theme.row}">` +
                `<span style="${theme.key}">${safeKeyHtml}</span>` +
                `<span style="${theme.val}">${gVal}</span>` +
                `</div>`
            );
        }
    }

    const patternBody = `<${tag}>\\s*` + regexLines.join('\\s*\\r?\\n\\s*') + `\\s*<\\/${tag}>`;
    // 转义正则分隔符 /
    const escapedForST = patternBody.replace(/(?<!\\)\//g, '\\/');
    const findRegex = `/${escapedForST}/gsi`;

    const replaceString =
        `<details open style="${theme.wrap}">` +
        `<summary style="${theme.head}cursor:pointer;list-style:none;"><span>✦ ${title}</span><span style="font-size:11px;opacity:0.7;">点击折叠</span></summary>` +
        `<div>${htmlRows.join('')}</div>` +
        `</details>`;

    const regexScript = {
        id: `cd_status_${tag}`,
        scriptName: `状态栏渲染-${bundle.title || tag}`,
        findRegex,
        replaceString,
        trimStrings: [],
        placement: [2],
        disabled: false,
        markdownOnly: true,
        promptOnly: false,
        runOnEdit: true,
        substituteRegex: 0,
        minDepth: null,
        maxDepth: null,
    };

    const sampleBlock = bundle.sampleBlock?.trim() || buildInitialStatusBlock(bundle);
    const loreEntry = buildStatusRuleLoreEntry({ ...bundle, sampleBlock });
    const validation = validateAndPreviewRegex(regexScript, sampleBlock);

    return { regexScript, loreEntry, sampleBlock, validation };
}

/**
 * 真实 JS RegExp 解析与手机屏 HTML 预览校验
 */
export function validateAndPreviewRegex(regexScript, sampleText) {
    const errors = [];
    if (!regexScript?.findRegex) {
        return { ok: false, matched: false, errors: ['findRegex 为空'], renderedHtml: '' };
    }
    const raw = String(regexScript.findRegex).trim();
    let pattern = raw;
    let flags = 'gsi';
    const m = raw.match(/^\/([\s\S]*)\/([a-z]*)$/i);
    if (m) {
        pattern = m[1];
        flags = m[2] || 'g';
    }

    let re;
    try {
        re = new RegExp(pattern, flags);
    } catch (e) {
        return { ok: false, matched: false, errors: [`正则语法错误: ${e.message}`], renderedHtml: '' };
    }

    if (/<script\b/i.test(regexScript.replaceString || '')) {
        errors.push('replaceString 中包含 <script> 标签，会被酒馆安全过滤(DOMPurify)清除');
    }

    const input = String(sampleText || '');
    const matched = re.test(input);
    re.lastIndex = 0;
    if (!matched) {
        errors.push('正则未能匹配示例文本，请检查标签名、键名或换行格式是否一致');
    }

    let renderedHtml = input;
    if (matched) {
        renderedHtml = input.replace(re, regexScript.replaceString || '');
        if (/\$[1-9]/.test(renderedHtml)) {
            errors.push('替换结果中残留未捕获的 $1/$2 占位符，请检查捕获组数量');
        }
    }

    return {
        ok: errors.length === 0 && matched,
        matched,
        errors,
        renderedHtml,
    };
}
