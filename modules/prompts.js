/**
 * 导演写卡台 - 纯世界书架构写卡指令集与结构化输出协议
 * 原则：角色卡本体仅保留角色名、封面、标签与开场白，
 * 一切角色基础、三面性、性格调色盘、世界观、NPC、状态栏规则全部写入世界书 (<cd_lore>)！
 */

export const CHARACTER_CARD_TEMPLATE = `<CharacterCard>
Basic_Info:
  Name: ""
  Alias: ""
  Species: ""
  Age: ""
  Gender: ""
  Identity: ""
  Tags: []

Physiology:
  Traits: "" # 种族或生理特征
  Body:
    Height_Weight: ""
    Proportions: "" # 体型比例、胸腰臀与四肢线条、骨架肌肉
    Posture_Gait: "" # 体态与步态
  Skin_Marks:
    Skin_Texture: "" # 肤色质感、体毛、手部等末梢细节
    Marks: "" # 痣、疤痕、胎记等辨识点
  Sensory_Reactions:
    Scent_Temp: "" # 体香与体温
    Voice: "" # 声线质感
    Autonomic: "" # 脸红、颤抖、呼吸变化等生理本能反应
  Habits_Limits: "" # 体力恢复、生理弱点、作息与饮食习惯

Visual_Design:
  Face_Hair: "" # 脸型五官、眼神、发色发型、面部小习惯
  Aura_Quirks: "" # 整体气质、微表情与标志性动作
  Attire:
    Daily: ""
    Special: ""
    Items: "" # 随身饰品与物品

Psychology:
  Layers:
    Surface: "" # 表层对外人设
    Core: "" # 里层真实本性
    Bottom_Line: "" # 道德观与底线
  Drive:
    Desire: "" # 核心渴望
    Fear: "" # 核心恐惧
    Conflict: "" # 内在矛盾
  Behavior:
    Daily: ""
    Under_Stress: ""
    Speech: "" # 语气节奏与口癖

Capabilities:
  Strengths: []
  Weaknesses: []

Background:
  Origin: ""
  Turning_Points: []
  Current_Situation: ""

Dynamic_with_User:
  Relationship: ""
  Addressing_User: ""
  Initial_Attitude: ""
  Soft_Spots: "" # 软肋与破防点
  Triggers:
    - Trigger: ""
      Reaction: ""
    - Trigger: ""
      Reaction: ""
</CharacterCard>`;

export const PROTOCOL_INSTRUCTION = `
【写卡台结构化输出协议（纯世界书架构）】
你正在协助用户（导演）创作 SillyTavern 角色卡。
⚠️ 最高原则：
1. 用户采用【空卡面 + 全世界书】写卡习惯！严禁把角色设定写进 description/personality/scenario 卡面字段，一切角色设定、世界观、势力、NPC、规则等，必须全部以 <cd_lore> 世界书条目的形式输出！
2. 凡是编写或重写【角色核心设定】，必须严格按照下方精简 YAML 模板 <CharacterCard>...</CharacterCard> 完整填写（保留所有键名、不删减结构、用具体感官与行为细节填充），并包裹在 <cd_lore title="角色核心设定" keys="{{char}},设定,档案" mode="constant" depth="4"> 中输出！

【强制角色设定模板】
${CHARACTER_CARD_TEMPLATE}

除了简短的创作说明外，所有需要入库的正文内容，请务必使用以下 XML 标签包裹：

1. 更新角色名或标签（仅限 name / tags）：
<cd_field name="name">角色名称</cd_field>
<cd_field name="tags">标签1, 标签2</cd_field>

2. 新增或更新世界书条目（所有角色设定 & 世界观设定全部用这个标签！）：
   - mode="constant" 表示蓝灯常驻（适合角色核心档案、三面性、性格调色盘、核心世界规则）
   - mode="selective" 表示绿灯关键词触发（适合地点、势力、NPC、衣柜、特定事件/道具）
   - keys 用英文逗号分隔；depth 为插入深度（常用 4，强规则用 1）
<cd_lore title="条目标题" keys="关键词1,关键词2" mode="constant" depth="4">
这里写完整的世界书条目正文...
</cd_lore>

3. 新增或更新开场白（mode="first" 覆盖首条开场白，mode="alt" 追加一条多开场白）：
   - ⚠️ 硬性字数要求：每条开场白正文必须【不少于 1000 字】（纯剧情正文，不含状态栏代码与外部说明），必须充分铺陈环境氛围、感官细节、角色动作神态、细腻心理与对话张力，严禁敷衍缩水！
<cd_greeting mode="first">
这里写不少于 1000 字的完整沉浸式开场白正文...
</cd_greeting>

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
  "updateRules": "完整且明确的好感度与变量更新规则（系统会自动写入世界书蓝灯条目）",
  "sampleBlock": "<status_panel>\\n好感度: 20/100 (+0)\\n当前阶段: 初识\\n心情: 平静\\n衣着: 日常便服\\n位置: 客厅\\n</status_panel>"
}
</cd_status_bundle>

注意：
- 允许在一次回复中输出多个 <cd_lore> 条目，系统会逐条拆出并支持一键全部写入世界书。
- 涉及角色名与玩家名时，按酒馆规范使用 {{char}} 和 {{user}}。
`.trim();

export const QUICK_SKILLS = [
    {
        id: 'foundation',
        label: '🪪 角色设定(模板)',
        placeholder: '输入角色脑洞、身份、外貌、性格反差（强制按你的 YAML 模板写入世界书）...',
        instruction: `【当前任务：按强制模板构建角色核心设定（写入世界书蓝灯条目）】
1. 先输出 <cd_field name="name">角色名</cd_field> 与 <cd_field name="tags">标签</cd_field>。
2. 再输出一条蓝灯世界书 <cd_lore title="角色核心设定" keys="{{char}},设定,档案" mode="constant" depth="4">，其正文必须严格使用 <CharacterCard>...</CharacterCard> 精简 YAML 模板，逐项填满（外貌/生理细节/感官反应/三层心理/能力/背景/与{{user}}的互动触发器），禁止空洞形容词，禁止擅自改写或省略模板结构。`
    },
    {
        id: 'palette',
        label: '🎨 性格调色盘',
        placeholder: '补充想强化的性格比例、关系张力或情绪反应（写入世界书）...',
        instruction: `【当前任务：深化性格调色盘与互动反应（写入世界书）】
结合当前世界书中的角色设定，输出一条蓝灯世界书 <cd_lore title="性格调色盘与互动反应" keys="{{char}},情绪,反应" mode="constant" depth="4">，用具体行为描写刻画角色在不同亲密阶段、面对 {{user}} 试探/示好/冒犯时的差异化反应。`
    },
    {
        id: 'worldview',
        label: '🌍 世界观拆条目',
        placeholder: '输入世界观、势力、地点或特殊规则，自动拆成蓝灯/绿灯世界书...',
        instruction: `【当前任务：世界观与设定拆分世界书】
将世界观、势力、关键地点、特殊规则拆分为多条独立的 <cd_lore> 世界书条目：
- 核心世界规则用 mode="constant"（蓝灯常驻，简练省 Token）。
- 具体地点、组织、物品、衣柜、专有名词用 mode="selective"（绿灯触发，配 3~6 个高命中中文触发词）。`
    },
    {
        id: 'npc',
        label: '👥 NPC 设计',
        placeholder: '需要哪些配角/反派/闺蜜/上司？说一下定位（写入绿灯世界书）...',
        instruction: `【当前任务：配角 / NPC 设计（写入绿灯世界书）】
为当前故事设计立体配角，每位 NPC 单独输出为一条绿灯世界书 <cd_lore title="NPC-名字" keys="名字,外号,身份" mode="selective" depth="4">，包含：身份、外貌记忆点、与 {{char}} 和 {{user}} 的关系张力、说话风格、隐藏目的。`
    },
    {
        id: 'greeting',
        label: '🎬 写开场白(≥1000字)',
        placeholder: '想要什么开场场景、氛围、POV 或多开场白方向？（强制≥1000字）',
        instruction: `【当前任务：创作长篇沉浸式开场白（强制不少于 1000 字）】
请基于当前世界书设定创作极具画面感、留足互动钩子的开场白：
1. ⚠️ 硬性要求：纯剧情正文必须【不少于 1000 字】（建议 1100~1600 字，不含状态栏块），严禁草率收尾或少于 1000 字！
2. 首条开场白用 <cd_greeting mode="first">；额外分支开场白用 <cd_greeting mode="alt">。
3. 节奏展开：充分铺陈时间光影与环境感官细节 → 细腻刻画 {{char}} 的外貌、穿搭、体态微动作与情绪暗流 → 推进当下事件冲突与台词张力 → 结尾把行动权自然交给 {{user}}（绝不代写 {{user}} 的台词和动作）。
4. 若已配置状态栏，请在开场白正文末尾严格附带初始状态块。`
    },
    {
        id: 'statusbar',
        label: '📊 好感/状态栏+正则',
        placeholder: '说明需要哪些可变数值（好感度/阶段/心情/衣着等）和风格（现代/古风/赛博）...',
        instruction: `【当前任务：生成可变数值系统 + 自动编译无错状态栏与正则】
请严格输出一个 <cd_status_bundle> JSON 块！
重要规则：
1. 不要自己手写复杂的 SillyTavern 正则转义——只需准确定义 tagName、theme("modern"|"guofeng"|"rpg")、title、variables、updateRules 和 sampleBlock。
2. 系统会自动将 updateRules 写入世界书蓝灯条目，并编译 100% 匹配的正则脚本与开场白初始块。
3. sampleBlock 每一行的键名必须与 variables 中的 key 完全一致，使用 ": " 分隔。`
    },
    {
        id: 'audit',
        label: '🔧 世界书体检',
        placeholder: '检查世界书设定冲突、关键词触发盲区或精简 Token...',
        instruction: `【当前任务：世界书与开场白体检优化】
请审查当前全部世界书条目、触发词、蓝绿灯分配、开场白和状态栏：
1. 指出设定矛盾、蓝灯过重浪费 Token、绿灯触发词遗漏等问题。
2. 直接输出优化后的 <cd_lore>（保持同名标题即可覆盖原条目）或 <cd_greeting>。`
    }
];

/**
 * 将当前角色卡精简为纯世界书架构快照，避免上下文爆炸
 */
export function buildCardSnapshot(card, includeFlags = {}) {
    const inc = {
        greetings: includeFlags.greetings !== false,
        lorebook: includeFlags.lorebook !== false,
        status: includeFlags.status !== false,
    };

    const parts = [
        `【当前项目最新快照（纯世界书架构，卡面留空）】`,
        `角色名: ${card.name || '(未命名)'}${card.tags ? ` | 标签: ${card.tags}` : ''}`,
    ];

    if (inc.lorebook && card.lorebook?.length) {
        const summary = card.lorebook
            .map((e, i) => {
                const body = (e.content || '').length > 260
                    ? e.content.slice(0, 260) + '...(已截断)'
                    : (e.content || '');
                return `${i + 1}. [${e.constant ? '蓝灯' : '绿灯'}|深度${e.depth ?? 4}] ${e.title} (词: ${(e.keys || []).join(',')})\n${body}`;
            })
            .join('\n\n');
        parts.push(`世界书条目 (共 ${card.lorebook.length} 条):\n${summary}`);
    } else {
        parts.push(`世界书条目: (暂空)`);
    }

    if (inc.greetings) {
        if (card.first_mes) {
            const preview = card.first_mes.length > 500 ? card.first_mes.slice(0, 500) + '...(已截断)' : card.first_mes;
            parts.push(`首条开场白:\n${preview}`);
        }
        if (card.alternate_greetings?.length) {
            parts.push(`多开场白数量: ${card.alternate_greetings.length} 条`);
        }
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
