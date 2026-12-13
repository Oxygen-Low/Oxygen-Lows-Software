/**
 * Translations for the offline (API-less) WebDefender dashboard.
 *
 * The page is server-rendered, so its strings live here rather than in the SPA's
 * client/locales bundle (which would be pulled into the server build). Every
 * locale must define the full OfflineDashStrings shape — TypeScript enforces it,
 * and offlineDashboard.i18n.test.ts asserts key parity at runtime.
 */

export type OfflineDashLocale = "en" | "es" | "ja" | "ko" | "ru" | "zh-CN";

/** Config fields rendered as rows, in page order within their section. */
export const OFFLINE_SETTING_KEYS = [
  "blockModeEnabled",
  "blockSqlInjection",
  "blockShellInjection",
  "blockPathTraversal",
  "blockSsrf",
  "blockXss",
  "blockNosqlInjection",
  "blockPrototypePollution",
  "blockBruteforce",
  "blockHttpDos",
  "blockHttpExploit",
  "blockBotnets",
  "blockSensitivePaths",
  "autoBlockSensitivePaths",
  "sensitivePathThreshold",
  "sensitivePathWindowSeconds",
  "sensitivePathBanDurationSeconds",
  "falseSensitiveFiles",
  "decoyRandomize",
  "decoySeed",
  "decoyIncludeCanary",
  "blockTor",
  "blockVpn",
  "blockCountries",
  "blockIps",
  "allowlistIps",
  "blockAdminBannedIps",
  "adminBannedIps",
  "blockAdBots",
  "blockAiAssistants",
  "blockAiScrapers",
  "blockAiSearchCrawlers",
  "blockDataHarvesters",
  "ddosProtection",
  "ddosThresholdRpm",
  "monitorOutbound",
  "batchLoggingEnabled",
  "batchLoggingIntervalSeconds",
  "onlyLogThreats",
  "logUniqueIpsOnly",
  "uniqueIpCooldownSeconds",
  "eventsLimit",
] as const;

export type OfflineSettingKey = (typeof OFFLINE_SETTING_KEYS)[number];

export type OfflineDashSection =
  | "blockingMode"
  | "injection"
  | "sensitivePaths"
  | "network"
  | "bots"
  | "ddos"
  | "logging"
  | "routes";

export type OfflineDashStrings = {
  htmlTitle: string;
  unavailableTitle: string;
  heading: string;
  loginSubtitle: string;
  dashboardSubtitle: string;
  passwordLabel: string;
  unlock: string;
  signOut: string;
  incorrectPassword: string;
  /** `{min}` is replaced with the minimum password length. */
  passwordMissing: string;
  notReady: string;
  unavailableSubtitle: string;
  /** `{appId}` is replaced with the enforced app id. */
  sourceNote: string;
  enabled: string;
  disabled: string;
  none: string;
  notSet: string;
  noRateLimit: string;
  sections: Record<OfflineDashSection, string>;
  settings: Record<OfflineSettingKey, string>;
};

const en: OfflineDashStrings = {
  htmlTitle: "WebDefender offline dashboard",
  unavailableTitle: "WebDefender offline mode unavailable",
  heading: "WebDefender",
  loginSubtitle: "Offline mode — enter the password from DEFENDER_PASSWORD.",
  dashboardSubtitle:
    "Offline mode — configuration is defined in code and enforced exactly as shown.",
  passwordLabel: "Password",
  unlock: "Unlock dashboard",
  signOut: "Sign out",
  incorrectPassword: "Incorrect password.",
  passwordMissing: "DEFENDER_PASSWORD must be set to at least {min} characters.",
  notReady: "Defender configuration is not ready yet. Reload in a moment.",
  unavailableSubtitle: "Offline mode is enabled but not usable.",
  sourceNote: "Source: server/config/webdefender.ts · App id: {appId}",
  enabled: "Enabled",
  disabled: "Disabled",
  none: "None",
  notSet: "Not set",
  noRateLimit: "No rate limit",
  sections: {
    blockingMode: "Blocking mode",
    injection: "Injection & exploit protection",
    sensitivePaths: "Sensitive paths & decoys",
    network: "Network, geo & IP rules",
    bots: "Bots & scrapers",
    ddos: "DDoS & rate limits",
    logging: "Logging & outbound monitoring",
    routes: "Tracked routes",
  },
  settings: {
    blockModeEnabled: "Block mode enabled",
    blockSqlInjection: "Block SQL injection",
    blockShellInjection: "Block shell injection",
    blockPathTraversal: "Block path traversal",
    blockSsrf: "Block SSRF",
    blockXss: "Block XSS",
    blockNosqlInjection: "Block NoSQL injection",
    blockPrototypePollution: "Block prototype pollution",
    blockBruteforce: "Block brute force",
    blockHttpDos: "Block HTTP DoS",
    blockHttpExploit: "Block HTTP exploits",
    blockBotnets: "Block botnets",
    blockSensitivePaths: "Block sensitive paths",
    autoBlockSensitivePaths: "Auto-block sensitive path probes",
    sensitivePathThreshold: "Sensitive path threshold",
    sensitivePathWindowSeconds: "Sensitive path window (seconds)",
    sensitivePathBanDurationSeconds: "Sensitive path ban (seconds)",
    falseSensitiveFiles: "Serve fake sensitive files",
    decoyRandomize: "Randomize decoy persona",
    decoySeed: "Decoy seed",
    decoyIncludeCanary: "Include canary token",
    blockTor: "Block TOR exit nodes",
    blockVpn: "Block VPN networks",
    blockCountries: "Blocked countries",
    blockIps: "Blocked IPs",
    allowlistIps: "Allowlisted IPs",
    blockAdminBannedIps: "Apply administrator banned IPs",
    adminBannedIps: "Administrator banned IPs",
    blockAdBots: "Block ad bots",
    blockAiAssistants: "Block AI assistants",
    blockAiScrapers: "Block AI scrapers",
    blockAiSearchCrawlers: "Block AI search crawlers",
    blockDataHarvesters: "Block data harvesters",
    ddosProtection: "DDoS protection",
    ddosThresholdRpm: "DDoS threshold (requests/minute)",
    monitorOutbound: "Monitor outbound connections",
    batchLoggingEnabled: "Batch logging",
    batchLoggingIntervalSeconds: "Batch interval (seconds)",
    onlyLogThreats: "Only log threats",
    logUniqueIpsOnly: "Log unique IPs only",
    uniqueIpCooldownSeconds: "Unique IP cooldown (seconds)",
    eventsLimit: "Event retention (events)",
  },
};

const es: OfflineDashStrings = {
  htmlTitle: "Panel offline de WebDefender",
  unavailableTitle: "Modo offline de WebDefender no disponible",
  heading: "WebDefender",
  loginSubtitle: "Modo offline: introduce la contraseña de DEFENDER_PASSWORD.",
  dashboardSubtitle:
    "Modo offline: la configuración se define en el código y se aplica exactamente como se muestra.",
  passwordLabel: "Contraseña",
  unlock: "Desbloquear el panel",
  signOut: "Cerrar sesión",
  incorrectPassword: "Contraseña incorrecta.",
  passwordMissing: "DEFENDER_PASSWORD debe tener al menos {min} caracteres.",
  notReady: "La configuración de Defender aún no está lista. Recarga en un momento.",
  unavailableSubtitle: "El modo offline está activado pero no es utilizable.",
  sourceNote: "Origen: server/config/webdefender.ts · ID de la app: {appId}",
  enabled: "Activado",
  disabled: "Desactivado",
  none: "Ninguno",
  notSet: "Sin definir",
  noRateLimit: "Sin límite de velocidad",
  sections: {
    blockingMode: "Modo de bloqueo",
    injection: "Protección contra inyección y exploits",
    sensitivePaths: "Rutas sensibles y señuelos",
    network: "Red, geolocalización y reglas de IP",
    bots: "Bots y scrapers",
    ddos: "DDoS y límites de velocidad",
    logging: "Registro y supervisión de salida",
    routes: "Rutas supervisadas",
  },
  settings: {
    blockModeEnabled: "Modo de bloqueo activado",
    blockSqlInjection: "Bloquear inyección SQL",
    blockShellInjection: "Bloquear inyección de shell",
    blockPathTraversal: "Bloquear salto de directorio",
    blockSsrf: "Bloquear SSRF",
    blockXss: "Bloquear XSS",
    blockNosqlInjection: "Bloquear inyección NoSQL",
    blockPrototypePollution: "Bloquear contaminación de prototipos",
    blockBruteforce: "Bloquear fuerza bruta",
    blockHttpDos: "Bloquear DoS HTTP",
    blockHttpExploit: "Bloquear exploits HTTP",
    blockBotnets: "Bloquear botnets",
    blockSensitivePaths: "Bloquear rutas sensibles",
    autoBlockSensitivePaths: "Bloqueo automático de sondeos de rutas sensibles",
    sensitivePathThreshold: "Umbral de rutas sensibles",
    sensitivePathWindowSeconds: "Ventana de rutas sensibles (segundos)",
    sensitivePathBanDurationSeconds: "Duración del bloqueo de rutas sensibles (segundos)",
    falseSensitiveFiles: "Servir archivos sensibles falsos",
    decoyRandomize: "Aleatorizar la persona señuelo",
    decoySeed: "Semilla del señuelo",
    decoyIncludeCanary: "Incluir token canario",
    blockTor: "Bloquear nodos de salida TOR",
    blockVpn: "Bloquear redes VPN",
    blockCountries: "Países bloqueados",
    blockIps: "IP bloqueadas",
    allowlistIps: "IP en lista blanca",
    blockAdminBannedIps: "Aplicar las IP bloqueadas por el administrador",
    adminBannedIps: "IP bloqueadas por el administrador",
    blockAdBots: "Bloquear bots publicitarios",
    blockAiAssistants: "Bloquear asistentes de IA",
    blockAiScrapers: "Bloquear scrapers de IA",
    blockAiSearchCrawlers: "Bloquear rastreadores de búsqueda de IA",
    blockDataHarvesters: "Bloquear recolectores de datos",
    ddosProtection: "Protección DDoS",
    ddosThresholdRpm: "Umbral DDoS (peticiones/minuto)",
    monitorOutbound: "Supervisar conexiones salientes",
    batchLoggingEnabled: "Registro por lotes",
    batchLoggingIntervalSeconds: "Intervalo por lotes (segundos)",
    onlyLogThreats: "Registrar solo amenazas",
    logUniqueIpsOnly: "Registrar solo IP únicas",
    uniqueIpCooldownSeconds: "Enfriamiento de IP únicas (segundos)",
    eventsLimit: "Retención de eventos (eventos)",
  },
};

const ja: OfflineDashStrings = {
  htmlTitle: "WebDefender オフライン ダッシュボード",
  unavailableTitle: "WebDefender オフラインモードは利用できません",
  heading: "WebDefender",
  loginSubtitle: "オフラインモード — DEFENDER_PASSWORD のパスワードを入力してください。",
  dashboardSubtitle: "オフラインモード — 設定はコードで定義され、表示どおりに適用されます。",
  passwordLabel: "パスワード",
  unlock: "ダッシュボードを開く",
  signOut: "サインアウト",
  incorrectPassword: "パスワードが正しくありません。",
  passwordMissing: "DEFENDER_PASSWORD は {min} 文字以上で設定してください。",
  notReady: "Defender の設定がまだ準備できていません。しばらくしてから再読み込みしてください。",
  unavailableSubtitle: "オフラインモードは有効ですが利用できません。",
  sourceNote: "参照元: server/config/webdefender.ts · アプリID: {appId}",
  enabled: "有効",
  disabled: "無効",
  none: "なし",
  notSet: "未設定",
  noRateLimit: "レート制限なし",
  sections: {
    blockingMode: "ブロックモード",
    injection: "インジェクションとエクスプロイト対策",
    sensitivePaths: "機密パスとデコイ",
    network: "ネットワーク・地域・IPルール",
    bots: "ボットとスクレイパー",
    ddos: "DDoSとレート制限",
    logging: "ログと外向き通信の監視",
    routes: "追跡中のルート",
  },
  settings: {
    blockModeEnabled: "ブロックモード有効",
    blockSqlInjection: "SQLインジェクションをブロック",
    blockShellInjection: "シェルインジェクションをブロック",
    blockPathTraversal: "パストラバーサルをブロック",
    blockSsrf: "SSRFをブロック",
    blockXss: "XSSをブロック",
    blockNosqlInjection: "NoSQLインジェクションをブロック",
    blockPrototypePollution: "プロトタイプ汚染をブロック",
    blockBruteforce: "ブルートフォースをブロック",
    blockHttpDos: "HTTP DoSをブロック",
    blockHttpExploit: "HTTPエクスプロイトをブロック",
    blockBotnets: "ボットネットをブロック",
    blockSensitivePaths: "機密パスをブロック",
    autoBlockSensitivePaths: "機密パスの探索を自動ブロック",
    sensitivePathThreshold: "機密パスのしきい値",
    sensitivePathWindowSeconds: "機密パスの観測期間（秒）",
    sensitivePathBanDurationSeconds: "機密パスのブロック期間（秒）",
    falseSensitiveFiles: "偽の機密ファイルを返す",
    decoyRandomize: "デコイペルソナをランダム化",
    decoySeed: "デコイシード",
    decoyIncludeCanary: "カナリアトークンを含める",
    blockTor: "TOR出口ノードをブロック",
    blockVpn: "VPNネットワークをブロック",
    blockCountries: "ブロックする国",
    blockIps: "ブロックするIP",
    allowlistIps: "許可リストのIP",
    blockAdminBannedIps: "管理者がBANしたIPを適用",
    adminBannedIps: "管理者がBANしたIP",
    blockAdBots: "広告ボットをブロック",
    blockAiAssistants: "AIアシスタントをブロック",
    blockAiScrapers: "AIスクレイパーをブロック",
    blockAiSearchCrawlers: "AI検索クローラーをブロック",
    blockDataHarvesters: "データハーベスタをブロック",
    ddosProtection: "DDoS対策",
    ddosThresholdRpm: "DDoSしきい値（リクエスト/分）",
    monitorOutbound: "外向き接続を監視",
    batchLoggingEnabled: "バッチログ",
    batchLoggingIntervalSeconds: "バッチ間隔（秒）",
    onlyLogThreats: "脅威のみ記録",
    logUniqueIpsOnly: "一意のIPのみ記録",
    uniqueIpCooldownSeconds: "一意IPのクールダウン（秒）",
    eventsLimit: "イベント保持件数",
  },
};

const ko: OfflineDashStrings = {
  htmlTitle: "WebDefender 오프라인 대시보드",
  unavailableTitle: "WebDefender 오프라인 모드를 사용할 수 없습니다",
  heading: "WebDefender",
  loginSubtitle: "오프라인 모드 — DEFENDER_PASSWORD의 비밀번호를 입력하세요.",
  dashboardSubtitle: "오프라인 모드 — 구성은 코드에 정의되어 있으며 표시된 그대로 적용됩니다.",
  passwordLabel: "비밀번호",
  unlock: "대시보드 열기",
  signOut: "로그아웃",
  incorrectPassword: "비밀번호가 올바르지 않습니다.",
  passwordMissing: "DEFENDER_PASSWORD는 최소 {min}자 이상이어야 합니다.",
  notReady: "Defender 구성이 아직 준비되지 않았습니다. 잠시 후 새로고침하세요.",
  unavailableSubtitle: "오프라인 모드가 활성화되어 있지만 사용할 수 없습니다.",
  sourceNote: "출처: server/config/webdefender.ts · 앱 ID: {appId}",
  enabled: "사용",
  disabled: "사용 안 함",
  none: "없음",
  notSet: "설정 안 됨",
  noRateLimit: "속도 제한 없음",
  sections: {
    blockingMode: "차단 모드",
    injection: "인젝션 및 익스플로잇 보호",
    sensitivePaths: "민감한 경로 및 디코이",
    network: "네트워크·지역·IP 규칙",
    bots: "봇 및 스크레이퍼",
    ddos: "DDoS 및 속도 제한",
    logging: "로깅 및 아웃바운드 모니터링",
    routes: "추적 중인 경로",
  },
  settings: {
    blockModeEnabled: "차단 모드 사용",
    blockSqlInjection: "SQL 인젝션 차단",
    blockShellInjection: "셸 인젝션 차단",
    blockPathTraversal: "경로 순회 차단",
    blockSsrf: "SSRF 차단",
    blockXss: "XSS 차단",
    blockNosqlInjection: "NoSQL 인젝션 차단",
    blockPrototypePollution: "프로토타입 오염 차단",
    blockBruteforce: "무차별 대입 차단",
    blockHttpDos: "HTTP DoS 차단",
    blockHttpExploit: "HTTP 익스플로잇 차단",
    blockBotnets: "봇넷 차단",
    blockSensitivePaths: "민감한 경로 차단",
    autoBlockSensitivePaths: "민감한 경로 탐색 자동 차단",
    sensitivePathThreshold: "민감한 경로 임계값",
    sensitivePathWindowSeconds: "민감한 경로 관찰 기간(초)",
    sensitivePathBanDurationSeconds: "민감한 경로 차단 기간(초)",
    falseSensitiveFiles: "가짜 민감 파일 제공",
    decoyRandomize: "디코이 페르소나 무작위화",
    decoySeed: "디코이 시드",
    decoyIncludeCanary: "카나리 토큰 포함",
    blockTor: "TOR 출구 노드 차단",
    blockVpn: "VPN 네트워크 차단",
    blockCountries: "차단 국가",
    blockIps: "차단 IP",
    allowlistIps: "허용 목록 IP",
    blockAdminBannedIps: "관리자 차단 IP 적용",
    adminBannedIps: "관리자가 차단한 IP",
    blockAdBots: "광고 봇 차단",
    blockAiAssistants: "AI 어시스턴트 차단",
    blockAiScrapers: "AI 스크레이퍼 차단",
    blockAiSearchCrawlers: "AI 검색 크롤러 차단",
    blockDataHarvesters: "데이터 수집기 차단",
    ddosProtection: "DDoS 보호",
    ddosThresholdRpm: "DDoS 임계값(요청/분)",
    monitorOutbound: "아웃바운드 연결 모니터링",
    batchLoggingEnabled: "배치 로깅",
    batchLoggingIntervalSeconds: "배치 간격(초)",
    onlyLogThreats: "위협만 기록",
    logUniqueIpsOnly: "고유 IP만 기록",
    uniqueIpCooldownSeconds: "고유 IP 쿨다운(초)",
    eventsLimit: "이벤트 보관 개수",
  },
};

const ru: OfflineDashStrings = {
  htmlTitle: "Автономная панель WebDefender",
  unavailableTitle: "Автономный режим WebDefender недоступен",
  heading: "WebDefender",
  loginSubtitle: "Автономный режим — введите пароль из DEFENDER_PASSWORD.",
  dashboardSubtitle:
    "Автономный режим — конфигурация задана в коде и применяется ровно так, как показано.",
  passwordLabel: "Пароль",
  unlock: "Открыть панель",
  signOut: "Выйти",
  incorrectPassword: "Неверный пароль.",
  passwordMissing: "DEFENDER_PASSWORD должен содержать не менее {min} символов.",
  notReady: "Конфигурация Defender ещё не готова. Обновите страницу через мгновение.",
  unavailableSubtitle: "Автономный режим включён, но недоступен.",
  sourceNote: "Источник: server/config/webdefender.ts · ID приложения: {appId}",
  enabled: "Включено",
  disabled: "Отключено",
  none: "Нет",
  notSet: "Не задано",
  noRateLimit: "Без ограничения скорости",
  sections: {
    blockingMode: "Режим блокировки",
    injection: "Защита от инъекций и эксплойтов",
    sensitivePaths: "Чувствительные пути и приманки",
    network: "Сеть, география и правила IP",
    bots: "Боты и скраперы",
    ddos: "DDoS и ограничения скорости",
    logging: "Журналирование и исходящий трафик",
    routes: "Отслеживаемые маршруты",
  },
  settings: {
    blockModeEnabled: "Режим блокировки включён",
    blockSqlInjection: "Блокировать SQL-инъекции",
    blockShellInjection: "Блокировать shell-инъекции",
    blockPathTraversal: "Блокировать обход путей",
    blockSsrf: "Блокировать SSRF",
    blockXss: "Блокировать XSS",
    blockNosqlInjection: "Блокировать NoSQL-инъекции",
    blockPrototypePollution: "Блокировать загрязнение прототипов",
    blockBruteforce: "Блокировать брутфорс",
    blockHttpDos: "Блокировать HTTP DoS",
    blockHttpExploit: "Блокировать HTTP-эксплойты",
    blockBotnets: "Блокировать ботнеты",
    blockSensitivePaths: "Блокировать чувствительные пути",
    autoBlockSensitivePaths: "Автоблокировка перебора чувствительных путей",
    sensitivePathThreshold: "Порог чувствительных путей",
    sensitivePathWindowSeconds: "Окно чувствительных путей (секунды)",
    sensitivePathBanDurationSeconds: "Блокировка чувствительных путей (секунды)",
    falseSensitiveFiles: "Отдавать поддельные чувствительные файлы",
    decoyRandomize: "Рандомизировать персону-приманку",
    decoySeed: "Сид приманки",
    decoyIncludeCanary: "Добавлять канареечный токен",
    blockTor: "Блокировать выходные узлы TOR",
    blockVpn: "Блокировать сети VPN",
    blockCountries: "Заблокированные страны",
    blockIps: "Заблокированные IP",
    allowlistIps: "IP в белом списке",
    blockAdminBannedIps: "Применять IP, забаненные администратором",
    adminBannedIps: "IP, забаненные администратором",
    blockAdBots: "Блокировать рекламных ботов",
    blockAiAssistants: "Блокировать ИИ-ассистентов",
    blockAiScrapers: "Блокировать ИИ-скраперы",
    blockAiSearchCrawlers: "Блокировать ИИ-поисковых краулеров",
    blockDataHarvesters: "Блокировать сборщики данных",
    ddosProtection: "Защита от DDoS",
    ddosThresholdRpm: "Порог DDoS (запросов/мин)",
    monitorOutbound: "Отслеживать исходящие соединения",
    batchLoggingEnabled: "Пакетное журналирование",
    batchLoggingIntervalSeconds: "Интервал пакетов (секунды)",
    onlyLogThreats: "Журналировать только угрозы",
    logUniqueIpsOnly: "Журналировать только уникальные IP",
    uniqueIpCooldownSeconds: "Задержка уникальных IP (секунды)",
    eventsLimit: "Хранение событий (событий)",
  },
};

const zhCN: OfflineDashStrings = {
  htmlTitle: "WebDefender 离线仪表盘",
  unavailableTitle: "WebDefender 离线模式不可用",
  heading: "WebDefender",
  loginSubtitle: "离线模式 — 请输入 DEFENDER_PASSWORD 中的密码。",
  dashboardSubtitle: "离线模式 — 配置在代码中定义，并按所示内容严格执行。",
  passwordLabel: "密码",
  unlock: "解锁仪表盘",
  signOut: "退出登录",
  incorrectPassword: "密码错误。",
  passwordMissing: "DEFENDER_PASSWORD 必须至少包含 {min} 个字符。",
  notReady: "Defender 配置尚未就绪，请稍后刷新。",
  unavailableSubtitle: "离线模式已启用，但无法使用。",
  sourceNote: "来源：server/config/webdefender.ts · 应用 ID：{appId}",
  enabled: "已启用",
  disabled: "已禁用",
  none: "无",
  notSet: "未设置",
  noRateLimit: "无速率限制",
  sections: {
    blockingMode: "拦截模式",
    injection: "注入与漏洞利用防护",
    sensitivePaths: "敏感路径与诱饵",
    network: "网络、地理与 IP 规则",
    bots: "机器人与抓取器",
    ddos: "DDoS 与速率限制",
    logging: "日志与出站监控",
    routes: "已跟踪的路由",
  },
  settings: {
    blockModeEnabled: "已启用拦截模式",
    blockSqlInjection: "拦截 SQL 注入",
    blockShellInjection: "拦截 Shell 注入",
    blockPathTraversal: "拦截路径遍历",
    blockSsrf: "拦截 SSRF",
    blockXss: "拦截 XSS",
    blockNosqlInjection: "拦截 NoSQL 注入",
    blockPrototypePollution: "拦截原型污染",
    blockBruteforce: "拦截暴力破解",
    blockHttpDos: "拦截 HTTP DoS",
    blockHttpExploit: "拦截 HTTP 漏洞利用",
    blockBotnets: "拦截僵尸网络",
    blockSensitivePaths: "拦截敏感路径",
    autoBlockSensitivePaths: "自动拦截敏感路径探测",
    sensitivePathThreshold: "敏感路径阈值",
    sensitivePathWindowSeconds: "敏感路径统计窗口（秒）",
    sensitivePathBanDurationSeconds: "敏感路径封禁时长（秒）",
    falseSensitiveFiles: "返回伪造的敏感文件",
    decoyRandomize: "随机化诱饵身份",
    decoySeed: "诱饵种子",
    decoyIncludeCanary: "包含金丝雀令牌",
    blockTor: "拦截 TOR 出口节点",
    blockVpn: "拦截 VPN 网络",
    blockCountries: "拦截的国家/地区",
    blockIps: "拦截的 IP",
    allowlistIps: "允许列表 IP",
    blockAdminBannedIps: "应用管理员封禁的 IP",
    adminBannedIps: "管理员封禁的 IP",
    blockAdBots: "拦截广告机器人",
    blockAiAssistants: "拦截 AI 助手",
    blockAiScrapers: "拦截 AI 抓取器",
    blockAiSearchCrawlers: "拦截 AI 搜索爬虫",
    blockDataHarvesters: "拦截数据采集器",
    ddosProtection: "DDoS 防护",
    ddosThresholdRpm: "DDoS 阈值（请求/分钟）",
    monitorOutbound: "监控出站连接",
    batchLoggingEnabled: "批量日志",
    batchLoggingIntervalSeconds: "批量间隔（秒）",
    onlyLogThreats: "仅记录威胁",
    logUniqueIpsOnly: "仅记录唯一 IP",
    uniqueIpCooldownSeconds: "唯一 IP 冷却时间（秒）",
    eventsLimit: "事件保留数量",
  },
};

export const OFFLINE_DASH_LOCALES: Record<OfflineDashLocale, OfflineDashStrings> = {
  en,
  es,
  ja,
  ko,
  ru,
  "zh-CN": zhCN,
};

const BASE_LANGUAGES: { base: string; locale: OfflineDashLocale }[] = [
  { base: "en", locale: "en" },
  { base: "es", locale: "es" },
  { base: "ja", locale: "ja" },
  { base: "ko", locale: "ko" },
  { base: "ru", locale: "ru" },
  { base: "zh", locale: "zh-CN" },
];

/**
 * Picks a dashboard locale from an Accept-Language header. Unknown languages and
 * wildcards fall back to English; q=0 entries are treated as unacceptable.
 */
export function resolveOfflineDashLocale(
  acceptLanguage: string | undefined | null,
): OfflineDashLocale {
  if (!acceptLanguage) return "en";

  const preferences = acceptLanguage
    .split(",")
    .map((part) => {
      const [rawTag, ...params] = part.trim().split(";");
      const tag = (rawTag || "").trim().toLowerCase();
      let quality = 1;
      for (const param of params) {
        const [name, value] = param.trim().split("=");
        if ((name || "").trim().toLowerCase() === "q") {
          const parsed = Number.parseFloat((value || "").trim());
          quality = Number.isFinite(parsed) ? parsed : 0;
        }
      }
      return { tag, quality };
    })
    .filter((entry) => entry.tag && entry.tag !== "*" && entry.quality > 0)
    .sort((a, b) => b.quality - a.quality);

  for (const entry of preferences) {
    const base = entry.tag.split("-")[0];
    const match = BASE_LANGUAGES.find((item) => item.base === base);
    if (match) return match.locale;
  }

  return "en";
}

/** Replaces `{name}` placeholders in a translated template. */
export function fillTemplate(
  template: string,
  values: Record<string, string | number>,
): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in values ? String(values[key]) : match,
  );
}