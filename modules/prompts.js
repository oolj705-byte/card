/**
 * 导演写卡台 - 模块化写卡指令集与结构化输出协议
 * 灵感源自模块化写卡工作流（角色基础/三面性/调色盘/世界观/NPC/开场白/可变状态栏），
 * 完全解耦底层预设，直接复用酒馆当前激活的 API 与预设。
 */

export const PROTOCOL_INSTRUCTION = `
【写卡台结构化输出协议】
你正在协助用户（导演）创作 SillyTavern 角色卡。
除了简短的创作说明外，所有需要写入角色卡的正文内容，请务必使用以下 XML 标签包裹，系统会自动解析为「一键入卡」卡片：

1. 更新基础字段（name / description / personality / scenario / system_prompt / post_history_instructions / creator_notes / tags）：
<cd_field name="description">
这里写完整字段内容...
</cd_field>

2. 新增或更新开场白（mode="first" 覆盖首条开场白，mode="alt" 追加一条多开场白）：
<cd_greeting mode="first">
这里写开场白正文...
</cd_greeting>

3. 新增世界书条目（mode="constant" 蓝灯常驻 / "selective" 绿灯触发；keys 用英文逗号分隔；depth 为插入深度如 4）：
<cd_lore title="条目标题" keys="关键词1,关键词2" mode="selective" depth="4">
这里写世界书条目正文...
</cd_lore>

4. 生成/修复【可变数值 + 状态栏 + 正则】完整包（务必严格输出合法 JSON）：
<cd_status_bundle>
{
  "tagName": "status_panel",
  "theme": "modern",
  "title": "角色状态栏",
  "variables": [
    {"key": "好感度", "type": "bar", "initial": "20/100", "delta": "+0", "min": 0, "max": 100, "desc": "0-30冷淡，31-60缓和，61-85暧昧，86-100深爱；单次变动-10到+10"},
    {"key": "当前阶段", "type": "badge", "initial": "初识", "desc": "随好感度区间自动切换"},
    {"key": "心情", "type": "text", "initial": "平静", "desc": "角色当下情绪"},
    {"key": "衣着", "type": "text", "initial": "日常便服", "desc": "当前穿着变化"},
    {"key": "位置", "type": "text", "initial": "客厅", "desc": "当前所在地点"}
  ],
  "updateRules": "完整且明确的好感度与变量更新规则（给扮演AI看，写入世界书蓝灯条目）",
  "sampleBlock": "<status_panel>\\n好感度: 20/100 (+0)\\n当前阶段: 初识\\n心情: 平静\\n衣着: 日常便服\\n位置: 客厅\\n</status_panel>"
}
</cd_status_bundle>

注意：
- 允许在一次回复中输出多个标签（例如同时输出 3 条 <cd_lore>）。
- 除非用户要求，不要把解释性废话写进标签内部。
- 涉及角色名与玩家名时，按酒馆规范使用 {{char}} 和 {{user}}。
`.trim();

export const QUICK_SKILLS = [
    {
        id: 'foundation',
        label: '🪪 角色基础+三面性',
        placeholder: '输入你的角色脑洞、性别、身份、核心反差...',
        instruction: `【当前任务：构建角色基础与三面性】
请按以下层次创作角色核心人设，并分别用 <cd_field name="name">、<cd_field name="description">、<cd_field name="personality"> 输出：
1. 基础档案：姓名、年龄、外貌特征（具体可感，避免空泛形容词）、身份背景、日常习惯。
2. 三面性架构：
   - 表层（对外人设）：他人眼中的模样、社交面具与说话方式。
   - 里层（熟人/独处）：卸下防备后的真实需求、脆弱点与癖好。
   - 暗面（极端情绪/欲望）：压抑的执念、底线触发后的反差行为。
3. 语言风格与动作锚点：给出 3~5 条具体口癖、微表情或标志性动作。`
    },
    {
        id: 'palette',
        label: '🎨 性格调色盘',
        placeholder: '补充想强化的性格比例、关系张力或情绪反应...',
        instruction: `【当前任务：深化性格调色盘与互动反应】
结合当前角色设定，为其补充“性格调色盘”（不同情绪/亲密阶段下的反应差异、对 {{user}} 试探/示好/冒犯时的具体反馈），以 <cd_lore title="性格调色盘与行为反应" keys="{{char}},性格" mode="constant" depth="4"> 或更新 <cd_field name="description"> 的方式输出。避免空洞标签，全用具体行为描写。`
    },
    {
        id: 'worldview',
        label: '🌍 拆世界书',
        placeholder: '输入世界观、势力、地点或特殊规则，AI 会自动拆成条目...',
        instruction: `【当前任务：世界观与设定拆分世界书】
将世界观、势力、关键地点、特殊规则拆分为结构清晰的 SillyTavern 世界书条目。
每个条目单独使用 <cd_lore title="..." keys="..." mode="selective|constant" depth="4"> 输出：
- 核心世界规则用 mode="constant"（蓝灯常驻，简练省 Token）。
- 具体地点、组织、物品、专有名词用 mode="selective"（绿灯触发，配 3~6 个高命中中文触发词）。`
    },
    {
        id: 'npc',
        label: '👥 NPC 设计',
        placeholder: '需要哪些配角/反派/闺蜜/上司？说一下定位...',
        instruction: `【当前任务：配角 / NPC 设计】
为当前故事设计立体的配角，每位 NPC 单独输出为一条绿灯世界书 <cd_lore title="NPC-名字" keys="名字,外号,身份" mode="selective" depth="4">，包含：身份、外貌记忆点、与 {{char}} 和 {{user}} 的关系张力、说话风格、隐藏目的。`
    },
    {
        id: 'greeting',
        label: '🎬 写开场白',
        placeholder: '想要什么开场场景、氛围、POV 或多开场白方向？',
        instruction: `【当前任务：创作沉浸式开场白】
请创作极具画面感、留足互动钩子的开场白：
- 如果是首条开场白，使用 <cd_greeting mode="first">；如果是额外分支开场白，使用 <cd_greeting mode="alt">。
- 开头迅速锚定时间、空间、感官细节与 {{char}} 当前状态；结尾把行动权自然交给 {{user}}，不要替 {{user}} 决定台词和行动。
- 若当前卡片已配置状态栏，请在开场白末尾严格附带初始状态块。`
    },
    {
        id: 'statusbar',
        label: '📊 好感/状态栏+正则',
        placeholder: '说明你需要哪些可变数值（如好感度、堕落度、阶段、心情、衣着、金钱等）和风格（现代/古风/赛博）...',
        instruction: `【当前任务：生成可变数值系统 + 自动编译无错状态栏与正则】
请严格输出一个 <cd_status_bundle> JSON 块！
重要规则（避免正则出错）：
1. 不要自己手写复杂的 SillyTavern 正则表达式和转义 HTML——你只需在 <cd_status_bundle> 里准确定义：
   - tagName（建议 "status_panel"）
   - theme（可选 "modern" 现代霓虹 / "guofeng" 古风卷轴 / "rpg" 赛博RPG）
   - title（状态栏标题）
   - variables 数组（每个变量含 key, type["bar"|"badge"|"text"], initial, delta, min, max, desc）
   - updateRules（给扮演 AI 看的清晰更新准则：何时增减好感度、单次变化幅度、各阶段阈值与态度变化、严禁跳过输出）
   - sampleBlock（严格按 "<tagName>\\n键: 值\\n...</tagName>" 格式写出的初始示例，供系统自动编译 100% 匹配的正则与实时渲染测试！）
2. sampleBlock 中每一行的键名必须与 variables 中的 key 完全一致，使用英文冒号加空格 ": " 分隔。`
    },
    {
        id: 'audit',
        label: '🔧 体检与精简',
        placeholder: '想检查设定冲突、补全缺失，还是压缩 Token？',
        instruction: `【当前任务：角色卡体检与优化】
请审查当前角色卡的人设、开场白、世界书和状态栏：
1. 指出设定矛盾、人设单薄、关键词触发盲区或 Token 冗余之处。
2. 直接给出优化后的替换标签（<cd_field> / <cd_lore> 等），方便用户一键应用。`
    }
];

/**
 * 将当前角色卡精简为结构化快照，避免上下文爆炸
 */
export function buildCardSnapshot(card, includeFlags = {}) {
    const inc = {
        core: includeFlags.core !== false,
        greetings: includeFlags.greetings !== false,
        lorebook: includeFlags.lorebook !== false,
        status: includeFlags.status !== false,
    };

    const parts = [`【当前角色卡最新快照】`];
    if (inc.core) {
        parts.push(`角色名: ${card.name || '(未命名)'}`);
        if (card.description) parts.push(`人设(Description):\n${card.description}`);
        if (card.personality) parts.push(`性格(Personality):\n${card.personality}`);
        if (card.scenario) parts.push(`场景(Scenario):\n${card.scenario}`);
        if (card.system_prompt) parts.push(`系统提示词:\n${card.system_prompt}`);
    }
    if (inc.greetings) {
        if (card.first_mes) {
            const preview = card.first_mes.length > 600 ? card.first_mes.slice(0, 600) + '...(已截断)' : card.first_mes;
            parts.push(`首条开场白:\n${preview}`);
        }
        if (card.alternate_greetings?.length) {
            parts.push(`多开场白数量: ${card.alternate_greetings.length} 条`);
        }
    }
    if (inc.lorebook && card.lorebook?.length) {
        const summary = card.lorebook
            .map((e, i) => `${i + 1}. [${e.constant ? '蓝灯' : '绿灯'}|深度${e.depth ?? 4}] ${e.title} (词: ${(e.keys || []).join(',')}) - ${(e.content || '').slice(0, 120)}${(e.content || '').length > 120 ? '...' : ''}`)
            .join('\n');
        parts.push(`世界书条目 (${card.lorebook.length}条):\n${summary}`);
    }
    if (inc.status && card.statusConfig) {
        const sc = card.statusConfig;
        const varList = (sc.variables || []).map(v => `${v.key}(${v.type}:${v.initial})`).join(', ');
        parts.push(`当前状态栏配置: 标签<${sc.tagName}>, 主题=${sc.theme}, 变量=[${varList}]`);
    }
    return parts.join('\n\n');
}

/**
 * 组装发送给酒馆当前预设的导演请求文本
 */
export function buildDirectorPrompt({ card, chatHistory, userMessage, activeSkillId, includeFlags }) {
    const skill = QUICK_SKILLS.find(s => s.id === activeSkillId);
    const snapshot = buildCardSnapshot(card, includeFlags);
    const recent = (chatHistory || []).slice(-6).map(m => {
        const roleLabel = m.role === 'user' ? '导演(用户)' : '写卡助手';
        const text = (m.raw || m.text || '').slice(0, 1200);
        return `${roleLabel}: ${text}`;
    }).join('\n---\n');

    const blocks = [
        PROTOCOL_INSTRUCTION,
        snapshot,
    ];
    if (recent) {
        blocks.push(`【最近协作对话记录】\n${recent}`);
    }
    if (skill) {
        blocks.push(skill.instruction);
    }
    blocks.push(`【导演最新指令】\n${userMessage}`);
    return blocks.join('\n\n====================\n\n');
}
