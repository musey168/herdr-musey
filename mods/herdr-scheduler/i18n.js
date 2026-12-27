// The panel's languages. English is the source: the text in the code is the key, and a language maps
// keys to its own text ({0}, {1} are filled in). Anything a language doesn't have stays English.
// Pure: no herdr or gpui-kit import, so `node --test` runs it.

export const LANGUAGES = [["zh", "简体中文"], ["en", "English"], ["ko", "한글"]];

const KO = {
  // The panel
  "Scheduler": "스케줄러", "Settings": "설정", "Language": "언어", "Report a bug": "버그 신고",
  "Copies the versions and the recent log, then opens a new GitHub issue to paste them into. Read it before you send it: the log can name your terminals, schedules and repositories.":
    "버전과 최근 로그를 복사하고, 붙여 넣을 새 GitHub 이슈를 엽니다. 보내기 전에 읽어 보세요. 로그에 터미널, 스케줄, 저장소 이름이 들어 있을 수 있습니다.",
  "Copy report and open GitHub": "리포트 복사하고 GitHub 열기", "Copied. Paste it into the issue": "복사했습니다. 이슈에 붙여 넣으세요", "Add schedule": "스케줄 추가", "Add script": "스크립트 추가", "New script": "새 스크립트",
  "A script checks something on a schedule and reacts only to what is new.": "스크립트는 정해진 주기마다 무언가를 확인하고, 새로 생긴 일에만 반응합니다.",
  "Check": "확인", "on its schedule": "정해진 주기마다", "New only": "새 항목만", "each item once": "항목마다 한 번",
  "React": "반응", "an agent, or a note": "에이전트 또는 알림",
  "Have an agent write it": "에이전트에게 맡기기",
  "The prompt explains how scripts work and makes the agent ask you what to build.": "프롬프트가 스크립트의 동작 방식을 알려 주고, 무엇을 만들지는 에이전트가 되묻게 합니다.",
  "Start in a new tab": "새 탭에서 시작", "Copy prompt": "프롬프트 복사", "Copied": "복사됨", "Show prompt": "프롬프트 보기", "Hide prompt": "프롬프트 숨기기",
  "Change its code": "코드 수정하기",
  "Update": "업데이트", "Update to {0}": "{0} 업데이트", "Update scheduler": "스케줄러 업데이트", "Have an agent update it": "에이전트에게 업데이트 맡기기",
  "herdr-scheduler {0} is out. You have v{1}.": "herdr-scheduler {0}이 나왔습니다. 지금 버전은 v{1}입니다.",
  "The agent reads the release, copies it over this mod and leaves your schedules in jobs/ alone.":
    "에이전트가 새 릴리스를 읽고 이 mod에 덮어씁니다. jobs/의 스케줄은 건드리지 않습니다.",
  "The prompt points the agent at this script's file and makes it ask you what to change.": "프롬프트가 이 스크립트의 파일을 알려 주고, 무엇을 바꿀지는 에이전트가 되묻게 합니다.",
  "Write it by hand": "직접 만들기",
  "Copy the example into the jobs folder and edit it. Its comments explain the format, and saving the file adds it here.":
    "예제를 jobs 폴더로 복사해서 고치세요. 형식은 파일의 주석에 설명돼 있고, 저장하면 여기에 나타납니다.",
  "New schedule": "새 스케줄", "Edit {0}": "{0} 수정",
  "{0} schedule": "스케줄 {0}개", "{0} schedules": "스케줄 {0}개", "Loading…": "불러오는 중…", "No schedules yet.": "아직 스케줄이 없습니다.",
  "A schedule is one JS file. Press Add schedule to make one, or copy one from mods/herdr-scheduler/examples/ to mods/herdr-scheduler/jobs/ and edit it; it shows up here when saved.":
    "스케줄 하나는 JS 파일 하나입니다. 스케줄 추가를 눌러 만들거나, mods/herdr-scheduler/examples/의 파일을 mods/herdr-scheduler/jobs/로 복사해서 고치세요. 저장하면 여기에 나타납니다.",
  "Timeline": "타임라인", "now": "지금",
  "Running": "실행 중", "Needs attention": "확인 필요", "Schedules": "스케줄", "Scripts": "스크립트", "Paused": "일시 정지", "{0} item, {1} new": "항목 {0}개, 새 항목 {1}개",
  "{0} items, {1} new": "항목 {0}개, 새 항목 {1}개",
  // When
  "just now": "방금", "{0}m ago": "{0}분 전", "{0}h ago": "{0}시간 전",
  // What a schedule or a run is doing, what started it, where it runs
  "broken": "오류", "blocked": "대기 중", "running": "실행 중", "paused": "일시 정지", "failed": "실패", "missed": "놓침",
  "interrupted": "중단됨", "starting": "시작 중", "done": "완료", "ended": "종료됨", "handled": "처리됨", "skipped": "건너뜀",
  "schedule": "예약", "catch-up": "따라잡기", "manual": "수동", "poll": "확인",
  "background": "백그라운드", "space": "스페이스", "worktree": "워크트리",
  // A schedule's page
  "Run now": "지금 실행", "Pause": "일시 정지", "Resume": "재개", "Edit": "수정", "Delete": "삭제", "Really delete": "정말 삭제",
  "Schedule": "일정", "Next": "다음 실행", "Status": "상태", "On": "켜짐", "Where": "위치", "Agent": "에이전트", "Runs": "실행 내용", "Checked": "확인",
  "{0}, catches up within {1}m": "{0}, {1}분 안이면 따라잡음", "background, {0}": "백그라운드, {0}", "space {0}": "스페이스 {0}",
  "worktree {0} of {1}": "{1}의 워크트리 {0}", "code: poll, handle": "코드: poll, handle", "code: poll, handle, ended": "코드: poll, handle, ended",
  "not since the last reload": "다시 로드된 뒤 아직 없음", "History": "이력", "No runs yet.": "아직 실행 기록이 없습니다.",
  "This run's terminal is gone.": "이 실행의 터미널은 없어졌습니다.",
  "checked": "확인함", "kept {0} days": "{0}일 보관", "All history": "전체 이력", "History of {0}": "{0} 이력",
  "{0} rounds, nothing new since {1}": "{1}부터 {0}회 확인, 새 항목 없음",
  "Keep history": "이력 보관", "keepHistory is whole days, like 30d": "이력 보관 기간은 30d처럼 일 단위로 씁니다",
  // The form
  "Name": "이름", "About": "설명", "Repeat": "반복", "Daily": "매일", "Weekdays": "평일", "Days": "요일 선택", "Every": "간격", "Cron": "크론",
  "Cron (minute hour day month weekday)": "크론 (분 시 일 월 요일)", "Next three runs": "다음 실행 3번", "today": "오늘", "tomorrow": "내일",
  "Timeout": "제한 시간", "End a run that is still going after this long.": "이 시간이 지나도 실행 중이면 끝냅니다.",
  "none, or 30m": "없음 또는 30m", "Search schedules": "스케줄 검색", "Pause all": "모두 일시 정지", "Resume all": "모두 재개",
  "No schedules match.": "맞는 스케줄이 없습니다.", "{0} timed out": "{0} 시간 초과", "it ran longer than {0}": "{0}보다 오래 걸려 끝냈습니다",
  "cron needs five fields: minute hour day month weekday": "크론은 다섯 칸이 필요합니다: 분 시 일 월 요일",
  "cron has no next run within four years": "4년 안에 다음 크론 실행 시각이 없습니다",
  "cron has no previous run within four years": "4년 안에 이전 크론 실행 시각이 없습니다",
  "Mo": "월", "Tu": "화", "We": "수", "Th": "목", "Fr": "금", "Sa": "토", "Su": "일",
  "Interval (5m, 2h, 1d)": "간격 (5m, 2h, 1d)", "Time (24h)": "시각 (24시간)", "Catch up a missed run within": "놓친 실행을 따라잡을 시간",
  "Folder": "폴더", "Run here": "여기서 실행", "Repository": "저장소", "This repository": "이 저장소", "Check out": "체크아웃",
  "Latest every run": "매번 최신 코드", "Keep a branch": "브랜치 유지", "Code to start from": "어떤 코드에서 시작할지",
  "Branch or commit to check out": "받아 올 브랜치 또는 커밋", "Branch name": "브랜치 이름",
  "No tab: the agent runs out of sight, and you read the run in this schedule's history.": "탭이 생기지 않습니다. 에이전트는 보이지 않는 곳에서 돌고, 실행 내용은 이 스케줄의 이력에서 봅니다.",
  "A new tab in the space you pick.": "고른 스페이스에 새 탭으로 뜹니다.",
  "A separate copy of the repository in its own space, so the agent never touches your working folder.": "저장소의 별도 사본을 만들어 그 스페이스에서 실행합니다. 지금 작업 중인 폴더는 건드리지 않습니다.",
  "Before every run it fetches and checks out what you name here, so each run starts from the newest code. Nothing is committed to it.":
    "실행할 때마다 여기 적은 것을 새로 받아 와서 시작합니다. 항상 최신 코드에서 출발하고, 이 사본에는 커밋이 쌓이지 않습니다.",
  "The branch is made once from the repository's current code, then left as the agent leaves it: its commits stay for the next run.":
    "브랜치를 처음 한 번만 만들고, 그 뒤로는 에이전트가 둔 상태 그대로 둡니다. 커밋이 다음 실행까지 남습니다.", "Background": "백그라운드", "Space": "스페이스", "Worktree": "워크트리",
  "Agent command": "에이전트 명령", "Prompt": "프롬프트", "Cancel": "취소", "Save": "저장", "Model": "모델", "default model": "기본 모델", "Edit the command": "명령 직접 수정", "What": "무엇을", "When": "언제", "Who and where": "누가 어디서",
  "next run in {0}": "다음 실행까지 {0}", "Reset to the file": "파일 값으로 되돌리기",
  "Changed in the panel: the file has other values.": "패널에서 변경됨: 파일의 값과 다릅니다.", "Choose…": "선택…",
  "none, or 2h": "없음, 또는 2h", "optional: what this schedule is for": "선택: 이 스케줄이 하는 일",
  "What the agent is told on every run": "실행할 때마다 에이전트에게 보낼 말",
  // Notifications
  "{0} didn't start": "{0} 시작 실패", "{0} failed": "{0} 실패", "{0} failed on {1}": "{0} 실패: {1}",
  // What is wrong with a schedule or a run
  "name is missing": "이름이 없습니다", "pick a space": "스페이스를 고르세요", "{0} is missing": "{0} 값이 없습니다",
  "schedule is missing": "schedule이 없습니다",
  "schedule needs every, daily, weekdays, or days with at": "schedule에는 every, daily, weekdays, 또는 days와 at이 필요합니다",
  "no default export": "default export가 없습니다", "about is a line of text": "about은 한 줄 글이어야 합니다",
  "a code schedule needs poll and handle functions": "코드 스케줄에는 poll과 handle 함수가 필요합니다",
  "ended must be a function": "ended는 함수여야 합니다",
  "where needs exactly one of background, space, worktree": "where에는 background, space, worktree 중 하나만 써야 합니다",
  "where.worktree needs repo": "where.worktree에는 repo가 필요합니다",
  'agent is a command, like ["claude", "--model", "haiku"]': 'agent는 ["claude", "--model", "haiku"] 같은 명령이어야 합니다',
  "prompt is missing": "prompt가 없습니다", "a name can't have / \\ : = in it or start with a dot": "이름에는 / \\ : = 를 쓸 수 없고, 점으로 시작할 수 없습니다",
  "the agent asked something before taking the prompt (a trust or permission dialog)": "에이전트가 프롬프트를 받기 전에 무언가를 물었습니다 (신뢰 또는 권한 확인 창)",
  "the agent exited before taking the prompt": "에이전트가 프롬프트를 받기 전에 종료됐습니다",
  "the agent wasn't ready after 2 minutes": "에이전트가 2분 안에 준비되지 않았습니다",
  "the agent asks whether to trust its folder: trust it once by hand, or give the run a cwd it trusts": "에이전트가 폴더를 신뢰할지 묻고 있습니다: 그 폴더에서 한 번 직접 신뢰하거나, 이미 신뢰하는 폴더를 cwd로 지정하세요",
  "poll must return an array of items": "poll은 항목 배열을 돌려줘야 합니다",
  "every item poll returns needs a key": "poll이 돌려주는 모든 항목에는 key가 필요합니다",
  "thread id must be a UUID": "세션 ID는 UUID여야 합니다", "message must be text": "메시지는 텍스트여야 합니다",
  "message is empty": "메시지가 비어 있습니다", "prompt is empty": "prompt가 비어 있습니다",
  "cwd must be a string": "cwd는 문자열이어야 합니다", "timeout must be a positive number of milliseconds": "timeout은 양의 밀리초여야 합니다",
  "codex command not found": "codex 명령을 찾을 수 없습니다",
  "codex exec returned no final message": "codex exec가 최종 메시지를 반환하지 않았습니다",
  "Target": "대상", "New agent": "새 에이전트", "Existing Codex session": "기존 Codex 세션", "Codex session": "Codex 세션",
  "The prompt is queued to this session with codex queue. No new agent or tab.": "이 세션에 codex queue로 프롬프트를 보냅니다. 새 에이전트나 탭은 열지 않습니다.",
  "No Codex sessions found.": "Codex 세션을 찾지 못했습니다.", "pick a Codex session": "Codex 세션을 고르세요",
  "pick a valid Codex session": "올바른 Codex 세션을 고르세요", "Untitled session": "제목 없는 세션", "unknown folder": "알 수 없는 폴더",
  "Session": "세션", "session {0}": "세션 {0}", "couldn't read Codex sessions": "Codex 세션을 읽지 못했습니다",
  "no Codex sessions found": "Codex 세션이 없습니다",
  "thread target needs a Codex session id (UUID)": "Codex 세션 ID(UUID)가 필요합니다", "thread name must be text": "세션 이름은 텍스트여야 합니다",
};

// Messages with a value inside, which can't be keys: English pattern, then the text ($1 is the value).
const KO_PATTERNS = [
  [/^"(.*)" is not a duration \(5m, 2h, 1d\)$/, "올바른 기간이 아닙니다: $1 (예: 5m, 2h, 1d)"],
  [/^"(.*)" is not a time \(09:30\)$/, "올바른 시각이 아닙니다: $1 (예: 09:30)"],
  [/^a schedule named (.*) is already there$/, "$1 스케줄이 이미 있습니다"],
  [/^the prompt wasn't sent: (.*)$/s, "프롬프트를 보내지 못했습니다: $1"],
  [/^no space "(.*)" on this machine$/, "이 컴퓨터에 $1 스페이스가 없습니다"],
  [/^ctx\.(\w+) works in handle only$/, "ctx.$1 호출은 handle 안에서만 됩니다"],
  // A schedule as schedule.js describes it
  [/^every (\d+)m$/, "$1분마다"], [/^every (\d+)h$/, "$1시간마다"], [/^every (\d+)d$/, "$1일마다"],
  [/^daily (\d\d:\d\d)$/, "매일 $1"], [/^weekdays (\d\d:\d\d)$/, "평일 $1"],
  [/^timed out after (.*)$/, "시간 초과: $1"],
  [/^message is too long \(max (\d+) chars\)$/, "메시지가 너무 깁니다 (최대 $1자)"],
  [/^queued to (.*)$/, "대기열에 추가됨: $1"],
  [/^codex queue failed: (.*)$/s, "codex queue 실패: $1"],
  [/^codex exec failed: (.*)$/s, "codex exec 실패: $1"],
  [/^codex exec returned no final message: (.*)$/s, "codex exec가 최종 메시지를 반환하지 않았습니다: $1"],
];
const KO_DAYS = { Sun: "일", Mon: "월", Tue: "화", Wed: "수", Thu: "목", Fri: "금", Sat: "토" };

// 简体中文（本仓库加的）：技术术语按仓库约定保留英文。
const ZH = {
  "Scheduler": "定时任务", "Settings": "设置", "Language": "语言", "Report a bug": "报告问题",
  "Copies the versions and the recent log, then opens a new GitHub issue to paste them into. Read it before you send it: the log can name your terminals, schedules and repositories.":
    "会把版本号和最近的日志复制到剪贴板，并打开一个新的 GitHub issue 供你粘贴。发送前先读一遍：日志里可能出现 terminal、定时任务和仓库的名字。",
  "Copy report and open GitHub": "复制报告并打开 GitHub", "Copied. Paste it into the issue": "已复制，粘贴到 issue 里", "Add schedule": "新建定时任务", "Add script": "新建脚本", "New script": "新脚本",
  "A script checks something on a schedule and reacts only to what is new.": "脚本按固定周期检查一件事，只对新增的内容做出反应。",
  "Check": "检查", "on its schedule": "按它自己的周期", "New only": "只看新增", "each item once": "每个条目只处理一次",
  "React": "处理", "an agent, or a note": "启动 agent，或只提醒你",
  "Have an agent write it": "让 agent 来写",
  "The prompt explains how scripts work and makes the agent ask you what to build.": "这段 prompt 会说明脚本怎么工作，并让 agent 先问清楚你要什么。",
  "Start in a new tab": "在新 tab 里开始", "Copy prompt": "复制 prompt", "Copied": "已复制", "Show prompt": "查看 prompt", "Hide prompt": "收起 prompt",
  "Change its code": "改它的代码",
  "Update": "更新", "Update to {0}": "更新到 {0}", "Update scheduler": "更新调度器", "Have an agent update it": "让 agent 来更新",
  "herdr-scheduler {0} is out. You have v{1}.": "herdr-scheduler {0} 已发布，你的是 v{1}。",
  "The agent reads the release, copies it over this mod and leaves your schedules in jobs/ alone.": "agent 会读 release，把新版覆盖到这个 mod，jobs/ 里你的定时任务不动。",
  "The prompt points the agent at this script's file and makes it ask you what to change.": "这段 prompt 会指向这个脚本的文件，并让 agent 先问你要改什么。",
  "Write it by hand": "自己写",
  "Copy the example into the jobs folder and edit it. Its comments explain the format, and saving the file adds it here.": "把示例复制到 jobs 文件夹里改。注释里写着格式；保存文件后这里就会出现它。",
  "New schedule": "新建定时任务", "Edit {0}": "编辑 {0}",
  "{0} schedule": "{0} 个定时任务", "{0} schedules": "{0} 个定时任务", "Loading…": "加载中…", "No schedules yet.": "还没有定时任务。",
  "A schedule is one JS file. Press Add schedule to make one, or copy one from mods/herdr-scheduler/examples/ to mods/herdr-scheduler/jobs/ and edit it; it shows up here when saved.":
    "一个定时任务就是一个 JS 文件。点「新建定时任务」做一个，或者把 mods/herdr-scheduler/examples/ 里的示例复制到 mods/herdr-scheduler/jobs/ 里改；保存后就会出现在这里。",
  "Timeline": "时间线", "now": "现在",
  "Running": "运行中", "Needs attention": "需要处理", "Schedules": "定时任务", "Scripts": "脚本", "Paused": "已暂停", "{0} item, {1} new": "{0} 个条目，{1} 个新增",
  "{0} items, {1} new": "{0} 个条目，{1} 个新增",
  "just now": "刚刚", "{0}m ago": "{0} 分钟前", "{0}h ago": "{0} 小时前",
  "broken": "配置有误", "blocked": "等你处理", "running": "运行中", "paused": "已暂停", "failed": "失败", "missed": "已错过",
  "interrupted": "被中断", "starting": "启动中", "done": "已完成", "ended": "已结束", "handled": "已处理", "skipped": "已跳过",
  "schedule": "定时", "catch-up": "补跑", "manual": "手动", "poll": "轮询",
  "background": "后台", "space": "space", "worktree": "worktree",
  "Run now": "立即运行", "Pause": "暂停", "Resume": "恢复", "Edit": "编辑", "Delete": "删除", "Really delete": "确认删除",
  "Schedule": "时间", "Next": "下次", "Status": "状态", "On": "开关", "Where": "运行位置", "Agent": "agent", "Runs": "运行内容", "Checked": "检查结果",
  "{0}, catches up within {1}m": "{0}，晚 {1} 分钟内会补跑", "background, {0}": "后台，{0}", "space {0}": "space {0}",
  "worktree {0} of {1}": "{1} 的 worktree {0}", "code: poll, handle": "代码：poll、handle", "code: poll, handle, ended": "代码：poll、handle、ended",
  "not since the last reload": "上次重载后还没跑过", "History": "历史", "No runs yet.": "还没有运行记录。",
  "This run's terminal is gone.": "这次运行的 terminal 已经不在了。",
  "checked": "已检查", "kept {0} days": "保留 {0} 天", "All history": "全部历史", "History of {0}": "{0} 的历史",
  "{0} rounds, nothing new since {1}": "检查了 {0} 轮，{1} 之后没有新增",
  "Keep history": "历史保留", "keepHistory is whole days, like 30d": "keepHistory 填整天数，比如 30d",
  "Name": "名称", "About": "说明", "Repeat": "重复", "Daily": "每天", "Weekdays": "工作日", "Days": "指定星期", "Every": "间隔", "Cron": "Cron",
  "Cron (minute hour day month weekday)": "Cron 表达式（分 时 日 月 周）", "Next three runs": "接下来三次运行", "today": "今天", "tomorrow": "明天",
  "Timeout": "超时", "End a run that is still going after this long.": "过了这个时间还没跑完，就结束这次运行。",
  "none, or 30m": "不限制，或填 30m", "Search schedules": "搜索定时任务", "Pause all": "全部暂停", "Resume all": "全部恢复",
  "No schedules match.": "没有匹配的定时任务。", "{0} timed out": "{0} 超时", "it ran longer than {0}": "跑了超过 {0} 被结束",
  "cron needs five fields: minute hour day month weekday": "Cron 需要五个字段：分 时 日 月 周",
  "cron has no next run within four years": "这个 Cron 表达式四年内没有下一次运行",
  "cron has no previous run within four years": "这个 Cron 表达式四年内没有上一次运行",
  "Mo": "一", "Tu": "二", "We": "三", "Th": "四", "Fr": "五", "Sa": "六", "Su": "日",
  "Interval (5m, 2h, 1d)": "间隔（5m、2h、1d）", "Time (24h)": "时间（24 小时制）", "Catch up a missed run within": "晚多少以内还补跑",
  "Folder": "文件夹", "Run here": "就在这里运行", "Repository": "仓库", "This repository": "这个仓库", "Check out": "要检出什么",
  "Latest every run": "每次都用最新代码", "Keep a branch": "保留一个 branch", "Code to start from": "从哪份代码开始",
  "Branch or commit to check out": "要检出的 branch 或 commit", "Branch name": "branch 名称",
  "No tab: the agent runs out of sight, and you read the run in this schedule's history.": "不开 tab：agent 在后台悄悄跑，运行结果在这个定时任务的历史里看。",
  "A new tab in the space you pick.": "在你选的 space 里开一个新 tab。",
  "A separate copy of the repository in its own space, so the agent never touches your working folder.": "仓库的一份独立副本，放在它自己的 space 里，agent 碰不到你正在用的文件夹。",
  "Before every run it fetches and checks out what you name here, so each run starts from the newest code. Nothing is committed to it.":
    "每次运行前都会 fetch 并检出这里指定的内容，所以每次都是从最新代码开始。不会往里 commit。",
  "The branch is made once from the repository's current code, then left as the agent leaves it: its commits stay for the next run.":
    "这个 branch 只在第一次用仓库当时的代码建一次，之后保持 agent 留下的样子：它的 commit 会留到下次运行。", "Background": "后台", "Space": "space", "Worktree": "worktree",
  "Agent command": "agent 命令", "Prompt": "prompt", "Cancel": "取消", "Save": "保存", "Model": "模型", "default model": "默认模型", "Edit the command": "直接改命令", "What": "做什么", "When": "什么时候", "Who and where": "谁来跑、在哪跑",
  "next run in {0}": "下次运行还有 {0}", "Reset to the file": "恢复成文件里的值",
  "Changed in the panel: the file has other values.": "在面板里改过：文件和这里不一样。", "Choose…": "选择…",
  "none, or 2h": "不补跑，或填 2h", "optional: what this schedule is for": "可选：这个定时任务是干什么的",
  "What the agent is told on every run": "每次运行时给 agent 的 prompt",
  "{0} didn't start": "{0} 没启动起来", "{0} failed": "{0} 失败", "{0} failed on {1}": "{0} 失败：{1}",
  "name is missing": "缺少名称", "pick a space": "要选一个 space", "{0} is missing": "缺少 {0}",
  "schedule is missing": "缺少 schedule",
  "schedule needs every, daily, weekdays, or days with at": "schedule 要写 every、daily、weekdays，或 days 配 at",
  "no default export": "没有 default export", "about is a line of text": "about 要是一行文字",
  "a code schedule needs poll and handle functions": "代码型定时任务需要 poll 和 handle 两个函数",
  "ended must be a function": "ended 必须是个函数",
  "where needs exactly one of background, space, worktree": "where 里 background、space、worktree 只能写一个",
  "where.worktree needs repo": "where.worktree 需要 repo",
  'agent is a command, like ["claude", "--model", "haiku"]': 'agent 是一条命令，比如 ["claude", "--model", "haiku"]',
  "prompt is missing": "缺少 prompt", "a name can't have / \\ : = in it or start with a dot": "名称里不能有 / \\ : =，也不能以点开头",
  "the agent asked something before taking the prompt (a trust or permission dialog)": "agent 收 prompt 之前先弹了个问题（信任或权限对话框）",
  "the agent exited before taking the prompt": "agent 没收 prompt 就退出了",
  "the agent wasn't ready after 2 minutes": "agent 2 分钟内没准备好",
  "the agent asks whether to trust its folder: trust it once by hand, or give the run a cwd it trusts": "agent 在问要不要信任这个文件夹：手动信任一次，或者换一个它已经信任的 cwd",
  "poll must return an array of items": "poll 必须返回一个条目数组",
  "every item poll returns needs a key": "poll 返回的每个条目都要有 key",
  "thread id must be a UUID": "会话 ID 必须是 UUID", "message must be text": "消息必须是文本",
  "message is empty": "消息不能为空", "prompt is empty": "prompt 不能为空",
  "cwd must be a string": "cwd 必须是路径字符串", "timeout must be a positive number of milliseconds": "timeout 必须是正的毫秒数",
  "codex command not found": "找不到 codex 命令",
  "codex exec returned no final message": "codex exec 没有返回最终消息",
  "Target": "发给", "New agent": "新开 agent", "Existing Codex session": "已有 Codex 会话", "Codex session": "Codex 会话",
  "The prompt is queued to this session with codex queue. No new agent or tab.": "用 codex queue 把 prompt 发到这个会话，不开新 agent 或 tab。",
  "No Codex sessions found.": "没找到 Codex 会话。", "pick a Codex session": "要选一个 Codex 会话", "pick a valid Codex session": "选一个有效的 Codex 会话",
  "Untitled session": "未命名会话", "unknown folder": "未知文件夹", "Session": "会话", "session {0}": "会话 {0}",
  "couldn't read Codex sessions": "读取 Codex 会话失败", "no Codex sessions found": "没找到 Codex 会话",
  "thread target needs a Codex session id (UUID)": "要填 Codex 会话 ID（UUID）", "thread name must be text": "会话名称必须是文本",
};

const ZH_PATTERNS = [
  [/^"(.*)" is not a duration \(5m, 2h, 1d\)$/, '"$1" 不是时长（例子：5m、2h、1d）'],
  [/^"(.*)" is not a time \(09:30\)$/, '"$1" 不是时间（例子：09:30）'],
  [/^a schedule named (.*) is already there$/, "已经有叫 $1 的定时任务了"],
  [/^the prompt wasn't sent: (.*)$/s, "prompt 没发出去：$1"],
  [/^no space "(.*)" on this machine$/, '这台机器上没有叫 "$1" 的 space'],
  [/^ctx\.(\w+) works in handle only$/, "ctx.$1 只能在 handle 里用"],
  [/^every (\d+)m$/, "每 $1 分钟"], [/^every (\d+)h$/, "每 $1 小时"], [/^every (\d+)d$/, "每 $1 天"],
  [/^daily (\d\d:\d\d)$/, "每天 $1"], [/^weekdays (\d\d:\d\d)$/, "工作日 $1"],
  [/^timed out after (.*)$/, "已超时：$1"],
  [/^message is too long \(max (\d+) chars\)$/, "消息太长（最多 $1 字）"],
  [/^queued to (.*)$/, "已排队到 $1"],
  [/^codex queue failed: (.*)$/s, "codex queue 失败：$1"],
  [/^codex exec failed: (.*)$/s, "codex exec 失败：$1"],
  [/^codex exec returned no final message: (.*)$/s, "codex exec 没有返回最终消息：$1"],
];
const ZH_DAYS = { Sun: "日", Mon: "一", Tue: "二", Wed: "三", Thu: "四", Fri: "五", Sat: "六" };
const DAY_LABEL = { ko: (d) => KO_DAYS[d], zh: (d) => `周${ZH_DAYS[d]}` };

const TEXTS = { zh: [ZH, ZH_PATTERNS], ko: [KO, KO_PATTERNS] };

// `key` in `lang`, with {0}, {1}... filled from `args`. Also takes a finished English message (an
// error, a described schedule) and gives it back translated when the language knows it.
export function say(lang, key, ...args) {
  const [texts, patterns] = TEXTS[lang] ?? [{}, []];
  let text = texts[key];
  if (text == null) {
    const hit = patterns.find(([re]) => re.test(key));
    text = hit ? key.replace(hit[0], hit[1]) : key;
    // "Mon, Wed 18:30": chosen days, which schedule.js names in English.
    if (!hit && DAY_LABEL[lang] && /^(Sun|Mon|Tue|Wed|Thu|Fri|Sat)(, (Sun|Mon|Tue|Wed|Thu|Fri|Sat))* \d\d:\d\d$/.test(key))
      text = key.replace(/[A-Z][a-z]{2}/g, DAY_LABEL[lang]);
  }
  return text.replace(/\{(\d+)\}/g, (_m, i) => args[i]);
}

// The keys a language has, for the test that checks the code's keys against it.
export const keys = (lang) => Object.keys(TEXTS[lang]?.[0] ?? {});
