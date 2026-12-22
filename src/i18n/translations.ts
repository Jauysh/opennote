import type { LanguageCode } from '../engine/types';

export interface TranslationSet {
  menu: string;
  guideBtn: string;
  desktopMode: string;
  boardMode: string;
  cursorMode: string;
  cropToBoard: string;
  select: string;
  pen: string;
  highlighter: string;
  eraser: string;
  shapes: string;
  text: string;
  notebookBtn: string;
  magicBox: string;
  undo: string;
  redo: string;
  clearSlide: string;
  slideToClear: string;
  newPage: string;
  deletePage: string;
  backgrounds: string;
  bgChalkGreen: string;
  bgChalkDark: string;
  bgNotebookWhite: string;
  bgPaperWarm: string;
  bgWhite: string;
  gridNone: string;
  gridPrimarySlant: string;
  gridPrimarySlant60: string;
  gridPrimaryType2: string;
  gridLarge: string;
  gridSquare: string;
  gridRuled: string;
  gridEnglish: string;
  gridMusic: string;
  gridDots: string;
  gridAxes: string;
  toggleMargin: string;
  toggleBoldLines: string;
  primaryTemplates: string;
  tplNumLine10: string;
  tplNumLine20: string;
  tplNumHouse: string;
  tplClock: string;
  tplCols2: string;
  tplCols3: string;
  tplVenn: string;
  clearTemplatesBtn: string;
  importPdf: string;
  exportPdf: string;
  saveLesson: string;
  openLesson: string;
  classroomSend: string;
  classroomQuickDesc: string;
  classroomQuickBtn: string;
  classroomDirectTitle: string;
  classroomSignIn: string;
  classroomSignOut: string;
  classroomPublishBtn: string;
  classroomPublishedOk: string;
  classroomPrintFriendly: string;
  classroomAutoLogoutNote: string;
  splitBoard: string;
  splitOff: string;
  split2: string;
  split3: string;
  studentZone: string;
  ruler: string;
  protractor: string;
  compass: string;
  timer: string;
  spotlight: string;
  curtain: string;
  randomPicker: string;
  swapDockSide: string;
  enterTextPrompt: string;
  cropInstruction: string;
  updateReady: string;
  checkUpdates: string;
  upToDateMsg: string;
  updateConfirmPrompt: string;
  updatingMsg: string;
  capturePageBtn: string;
  capturePageSaved: string;
  quickPdfBtn: string;
  eraserPartial: string;
  eraserWhole: string;
  palmErase: string;
  pdfPageRangePrompt: string;
  exitApp: string;
  newLesson: string;
  newLessonConfirm: string;
  newLessonDone: string;
  clearScreenInk: string;
  pdfSelectPages: string;
  pdfImportAll: string;
  pdfImportBtn: string;
  licensePersonalFree: string;
  licenseEvalDays: string;
  licenseOrgRequired: string;
  licenseExpired: string;
  licenseLifetime: string;
  licenseInvalidKey: string;
  licenseKeyPlaceholder: string;
  licenseActivated: string;
  licenseRevoked: string;
  licenseOverLimit: string;
}

export const TRANSLATIONS: Record<LanguageCode, TranslationSet> = {
  ro: {
    menu: 'Meniu',
    guideBtn: 'Ghid',
    desktopMode: 'Ecran',
    boardMode: 'Tablă',
    cursorMode: 'Cursor',
    cropToBoard: 'Decupare',
    select: 'Selectare',
    pen: 'Creion',
    highlighter: 'Marker',
    eraser: 'Radieră',
    shapes: 'Forme',
    text: 'Text',
    notebookBtn: 'Caiet',
    magicBox: 'Instrumente',
    undo: 'Înapoi',
    redo: 'Înainte',
    clearSlide: 'Șterge pagina',
    slideToClear: 'Glisează pentru ștergere totală',
    newPage: 'Pagină nouă',
    deletePage: 'Șterge pagina',
    backgrounds: 'Fundal & Caiet școlar',
    bgChalkGreen: 'Tablă verde',
    bgChalkDark: 'Tablă neagră',
    bgNotebookWhite: 'Caiet școlar',
    bgPaperWarm: 'Hârtie caldă',
    bgWhite: 'Tablă albă',
    gridNone: 'Fără linii',
    gridPrimarySlant: 'Tip I (Oblic 65°)',
    gridPrimarySlant60: 'Tip I (Oblic des 60°)',
    gridPrimaryType2: 'Tip II (2 linii)',
    gridLarge: 'Pătrățele mari (cl. 1)',
    gridSquare: 'Pătrățele',
    gridRuled: 'Dictando',
    gridEnglish: '4 linii (EN)',
    gridMusic: 'Portativ muzical',
    gridDots: 'Puncte',
    gridAxes: 'Axe X / Y',
    toggleMargin: 'Câmp roșu',
    toggleBoldLines: 'Linii clare',
    primaryTemplates: 'Șabloane clasele primare (1 clic)',
    tplNumLine10: 'Axa 0–10',
    tplNumLine20: 'Axa 0–20',
    tplNumHouse: 'Căsuța numerelor',
    tplClock: 'Ceas didactic',
    tplCols2: '2 Coloane',
    tplCols3: '3 Coloane',
    tplVenn: 'Diagrama Venn',
    clearTemplatesBtn: 'Elimină șablonul',
    importPdf: 'Deschide PDF',
    exportPdf: 'Salvează PDF',
    saveLesson: 'Salvează (.onote)',
    openLesson: 'Deschide (.onote)',
    classroomSend: 'Google Classroom',
    classroomQuickDesc: 'Salvează lecția ca PDF și deschide imediat Google Classroom în browser:',
    classroomQuickBtn: 'Salvează PDF & Deschide Classroom',
    classroomDirectTitle: 'Publicare directă în curs (Google Workspace)',
    classroomSignIn: 'Conectare Google (45 min)',
    classroomSignOut: 'Deconectare',
    classroomPublishBtn: 'Publică în cursul selectat',
    classroomPublishedOk: 'Lecția a fost publicată în Google Classroom!',
    classroomPrintFriendly: 'Fundal alb pentru imprimare / citire pe laptop',
    classroomAutoLogoutNote: 'Protecție tablă comună: sesiunea se închide automat după 45 min sau la ieșire.',
    splitBoard: 'Împărțire tablă (Elevi)',
    splitOff: 'Tablă întreagă',
    split2: '2 Elevi',
    split3: '3 Elevi',
    studentZone: 'Elev',
    ruler: 'Riglă',
    protractor: 'Raportor',
    compass: 'Compas',
    timer: 'Cronometru',
    spotlight: 'Reflector',
    curtain: 'Cortină',
    randomPicker: 'Alegere aleatorie',
    swapDockSide: 'Schimbă partea',
    enterTextPrompt: 'Introduceți textul sau formula:',
    cropInstruction: 'Trageți pe ecran pentru a decupa zona dorită pe tablă (ESC = anulare)',
    updateReady: 'Actualizare',
    checkUpdates: 'Verifică actualizări',
    upToDateMsg: 'Aveți deja cea mai nouă versiune OpenNote!',
    updateConfirmPrompt: 'Instalați acum versiunea nouă OpenNote? (Tabla curentă se salvează automat; repornire în ~3 secunde)',
    updatingMsg: 'Se descarcă actualizarea (~2.3 MB)...',
    capturePageBtn: '+Pagină',
    capturePageSaved: 'Pagina a fost adăugată în conspect!',
    quickPdfBtn: 'PDF',
    eraserPartial: 'Parțial (Precis)',
    eraserWhole: 'Linie întreagă',
    palmErase: 'Ștergere cu palma',
    pdfPageRangePrompt: 'PDF-ul are {n} pagini. Introduceți paginile dorite (ex: 1-10 sau 45-48):',
    exitApp: 'Ieșire',
    newLesson: 'Lecție nouă',
    newLessonConfirm: 'Sigur? Apasă din nou',
    newLessonDone: 'Tablă curată pregătită!',
    clearScreenInk: 'Șterge',
    pdfSelectPages: 'Pagini PDF ({n})',
    pdfImportAll: 'Toate',
    pdfImportBtn: 'Deschide paginile',
    licensePersonalFree: 'Personal • Gratuit',
    licenseEvalDays: 'Evaluare organizație • {n} zile',
    licenseOrgRequired: 'Necesită licență comercială (evaluare expirată)',
    licenseExpired: 'Licență expirată — reînnoiți',
    licenseLifetime: 'Pe viață',
    licenseInvalidKey: 'Cheie de licență invalidă!',
    licenseKeyPlaceholder: 'Introduceți cheia ON1....',
    licenseActivated: 'Licență activată:',
    licenseRevoked: 'Licență revocată',
    licenseOverLimit: 'Limită depășită ({a}/{m} table)',
  },
  ru: {
    menu: 'Меню',
    guideBtn: 'Справка',
    desktopMode: 'Экран',
    boardMode: 'Доска',
    cursorMode: 'Курсор',
    cropToBoard: 'Ножницы',
    select: 'Выбор',
    pen: 'Ручка',
    highlighter: 'Маркер',
    eraser: 'Ластик',
    shapes: 'Фигуры',
    text: 'Текст',
    notebookBtn: 'Тетрадь',
    magicBox: 'Инструменты',
    undo: 'Отмена',
    redo: 'Повтор',
    clearSlide: 'Очистить лист',
    slideToClear: 'Сдвиньте для очистки страницы',
    newPage: 'Новый лист',
    deletePage: 'Удалить лист',
    backgrounds: 'Фон и школьные тетради',
    bgChalkGreen: 'Зелёная доска',
    bgChalkDark: 'Чёрная доска',
    bgNotebookWhite: 'Школьная тетрадь',
    bgPaperWarm: 'Тёплая бумага',
    bgWhite: 'Белая доска',
    gridNone: 'Без сетки',
    gridPrimarySlant: '1 кл. Косая (65°)',
    gridPrimarySlant60: 'Частая косая (60°)',
    gridPrimaryType2: '2 кл. Узкая строка',
    gridLarge: 'Крупная клетка (1 кл.)',
    gridSquare: 'Обычная клетка',
    gridRuled: 'Широкая линейка',
    gridEnglish: 'Прописи (4 линии)',
    gridMusic: 'Нотный стан',
    gridDots: 'Точки',
    gridAxes: 'Оси X / Y',
    toggleMargin: 'Красные поля',
    toggleBoldLines: 'Яркие линии',
    primaryTemplates: 'Шаблоны начальной школы (в 1 клик)',
    tplNumLine10: 'Луч 0–10',
    tplNumLine20: 'Луч 0–20',
    tplNumHouse: 'Состав числа',
    tplClock: 'Учебные часы',
    tplCols2: '2 колонки',
    tplCols3: '3 колонки',
    tplVenn: 'Круги Венна',
    clearTemplatesBtn: 'Убрать шаблон',
    importPdf: 'Открыть PDF',
    exportPdf: 'Экспорт в PDF',
    saveLesson: 'Сохранить (.onote)',
    openLesson: 'Открыть (.onote)',
    classroomSend: 'Google Classroom',
    classroomQuickDesc: 'Сохранить конспект в PDF и сразу открыть Google Classroom в браузере:',
    classroomQuickBtn: 'Сохранить PDF и открыть Classroom',
    classroomDirectTitle: 'Прямая публикация в курс (Google Workspace)',
    classroomSignIn: 'Войти через Google (на 45 мин)',
    classroomSignOut: 'Выйти',
    classroomPublishBtn: 'Опубликовать в выбранный курс',
    classroomPublishedOk: 'Конспект успешно опубликован в Google Classroom!',
    classroomPrintFriendly: 'Белый фон для удобного чтения и печати',
    classroomAutoLogoutNote: 'Защита общей доски: аккаунт хранится только в RAM и выходит через 45 мин.',
    splitBoard: 'Разделить доску (Ученики)',
    splitOff: 'Вся доска',
    split2: '2 ученика',
    split3: '3 ученика',
    studentZone: 'Ученик',
    ruler: 'Линейка',
    protractor: 'Транспортир',
    compass: 'Циркуль',
    timer: 'Таймер',
    spotlight: 'Прожектор',
    curtain: 'Шторка',
    randomPicker: 'Случайный ученик',
    swapDockSide: 'Сменить сторону',
    enterTextPrompt: 'Введите текст или формулу:',
    cropInstruction: 'Выделите область экрана для переноса на доску (ESC — отмена)',
    updateReady: 'Обновить',
    checkUpdates: 'Проверить обновления',
    upToDateMsg: 'У вас уже установлена последняя версия OpenNote!',
    updateConfirmPrompt: 'Установить новую версию OpenNote сейчас? (Текущий урок сохранится автоматически, перезапуск ~3 сек.)',
    updatingMsg: 'Загрузка обновления (~2.3 MB)...',
    capturePageBtn: '+Слайд',
    capturePageSaved: 'Страница добавлена в конспект!',
    quickPdfBtn: 'PDF',
    eraserPartial: 'Частичный (Точный)',
    eraserWhole: 'Всю линию',
    palmErase: 'Стирание ладонью',
    pdfPageRangePrompt: 'В PDF {n} стр. Какие страницы открыть? (например: 1-10 или 45-48):',
    exitApp: 'Выход',
    newLesson: 'Новый урок',
    newLessonConfirm: 'Точно? Нажмите ещё раз',
    newLessonDone: 'Чистая доска готова!',
    clearScreenInk: 'Очистить',
    pdfSelectPages: 'Страницы PDF ({n})',
    pdfImportAll: 'Все',
    pdfImportBtn: 'Открыть страницы',
    licensePersonalFree: 'Личная • Бесплатно',
    licenseEvalDays: 'Пробный период орг. • {n} дн.',
    licenseOrgRequired: 'Требуется лицензия организации',
    licenseExpired: 'Срок лицензии истёк',
    licenseLifetime: 'Бессрочная',
    licenseInvalidKey: 'Недействительный ключ лицензии!',
    licenseKeyPlaceholder: 'Введите ключ ON1....',
    licenseActivated: 'Лицензия активирована:',
    licenseRevoked: 'Лицензия отозвана',
    licenseOverLimit: 'Превышен лимит ({a}/{m} досок)',
  },
  en: {
    menu: 'Menu',
    guideBtn: 'Guide',
    desktopMode: 'Desktop',
    boardMode: 'Board',
    cursorMode: 'Cursor',
    cropToBoard: 'Snip',
    select: 'Select',
    pen: 'Pen',
    highlighter: 'Highlighter',
    eraser: 'Eraser',
    shapes: 'Shapes',
    text: 'Text',
    notebookBtn: 'Notebook',
    magicBox: 'Tools',
    undo: 'Undo',
    redo: 'Redo',
    clearSlide: 'Clear page',
    slideToClear: 'Slide to clear entire page',
    newPage: 'New page',
    deletePage: 'Delete page',
    backgrounds: 'Background & School Notebooks',
    bgChalkGreen: 'Greenboard',
    bgChalkDark: 'Blackboard',
    bgNotebookWhite: 'School Notebook',
    bgPaperWarm: 'Warm paper',
    bgWhite: 'Whiteboard',
    gridNone: 'Blank',
    gridPrimarySlant: '1st Gr. Slant (65°)',
    gridPrimarySlant60: '60° Dense Slant',
    gridPrimaryType2: '2nd Gr. Double-line',
    gridLarge: 'Large Grid (1st Gr.)',
    gridSquare: 'Math grid',
    gridRuled: 'Ruled lines',
    gridEnglish: '4-line English',
    gridMusic: 'Music Staff',
    gridDots: 'Dot Grid',
    gridAxes: 'X / Y Axes',
    toggleMargin: 'Red margin',
    toggleBoldLines: 'Bold lines',
    primaryTemplates: 'Primary School Worksheets (1-tap)',
    tplNumLine10: 'Line 0–10',
    tplNumLine20: 'Line 0–20',
    tplNumHouse: 'Number House',
    tplClock: 'Clock Dial',
    tplCols2: '2 Columns',
    tplCols3: '3 Columns',
    tplVenn: 'Venn Diagram',
    clearTemplatesBtn: 'Remove template',
    importPdf: 'Import PDF',
    exportPdf: 'Export PDF',
    saveLesson: 'Save (.onote)',
    openLesson: 'Open (.onote)',
    classroomSend: 'Google Classroom',
    classroomQuickDesc: 'Export lesson notes as PDF and open Google Classroom in browser:',
    classroomQuickBtn: 'Save PDF & Open Classroom',
    classroomDirectTitle: 'Direct Course Publish (Google Workspace)',
    classroomSignIn: 'Sign in with Google (45 min)',
    classroomSignOut: 'Sign out',
    classroomPublishBtn: 'Publish to selected course',
    classroomPublishedOk: 'Lesson notes published to Google Classroom!',
    classroomPrintFriendly: 'Print-friendly white background',
    classroomAutoLogoutNote: 'Shared board guard: session stays in RAM only and auto-expires in 45 min.',
    splitBoard: 'Split Board (Students)',
    splitOff: 'Full board',
    split2: '2 Students',
    split3: '3 Students',
    studentZone: 'Student',
    ruler: 'Ruler',
    protractor: 'Protractor',
    compass: 'Compass',
    timer: 'Timer',
    spotlight: 'Spotlight',
    curtain: 'Curtain',
    randomPicker: 'Random Student',
    swapDockSide: 'Swap dock side',
    enterTextPrompt: 'Enter text or formula:',
    cropInstruction: 'Drag across the screen to snip onto the board (ESC to cancel)',
    updateReady: 'Update',
    checkUpdates: 'Check for updates',
    upToDateMsg: 'OpenNote is already up to date!',
    updateConfirmPrompt: 'Install the new OpenNote version now? (Your current board is saved automatically; restarts in ~3 sec)',
    updatingMsg: 'Downloading update (~2.3 MB)...',
    capturePageBtn: '+Page',
    capturePageSaved: 'Page added to lesson notes!',
    quickPdfBtn: 'PDF',
    eraserPartial: 'Partial (Split)',
    eraserWhole: 'Whole stroke',
    palmErase: 'Palm erase',
    pdfPageRangePrompt: 'PDF has {n} pages. Enter page range to open (e.g. 1-10 or 45-48):',
    exitApp: 'Exit',
    newLesson: 'New lesson',
    newLessonConfirm: 'Sure? Tap again',
    newLessonDone: 'Fresh board ready!',
    clearScreenInk: 'Clear',
    pdfSelectPages: 'PDF Pages ({n})',
    pdfImportAll: 'All',
    pdfImportBtn: 'Open pages',
    licensePersonalFree: 'Personal • Free',
    licenseEvalDays: 'Org Evaluation • {n}d left',
    licenseOrgRequired: 'Commercial Site License required',
    licenseExpired: 'License expired — please renew',
    licenseLifetime: 'Lifetime',
    licenseInvalidKey: 'Invalid license key!',
    licenseKeyPlaceholder: 'Paste ON1.... license key',
    licenseActivated: 'License activated:',
    licenseRevoked: 'License revoked',
    licenseOverLimit: 'Board limit exceeded ({a}/{m})',
  },
  tr: {
    menu: 'Menü',
    guideBtn: 'Rehber',
    desktopMode: 'Masaüstü',
    boardMode: 'Tahta',
    cursorMode: 'İmleç',
    cropToBoard: 'Kırp',
    select: 'Seçim',
    pen: 'Kalem',
    highlighter: 'Fosforlu',
    eraser: 'Silgi',
    shapes: 'Şekiller',
    text: 'Metin',
    notebookBtn: 'Defter',
    magicBox: 'Araçlar',
    undo: 'Geri',
    redo: 'İleri',
    clearSlide: 'Sayfayı temizle',
    slideToClear: 'Sayfayı silmek için kaydırın',
    newPage: 'Yeni sayfa',
    deletePage: 'Sayfayı sil',
    backgrounds: 'Arka Plan & Okul Defterleri',
    bgChalkGreen: 'Yeşil tahta',
    bgChalkDark: 'Siyah tahta',
    bgNotebookWhite: 'Okul defteri',
    bgPaperWarm: 'Sıcak kağıt',
    bgWhite: 'Beyaz tahta',
    gridNone: 'Çizgisiz',
    gridPrimarySlant: '1. Sınıf Eğik (65°)',
    gridPrimarySlant60: '60° Sık Eğik Yazı',
    gridPrimaryType2: '2. Sınıf Çift Çizgi',
    gridLarge: 'Büyük Kareli (1. Sınıf)',
    gridSquare: 'Kareli',
    gridRuled: 'Çizgili',
    gridEnglish: '4 Çizgili (EN)',
    gridMusic: 'Müzik Portesi',
    gridDots: 'Noktalı',
    gridAxes: 'X / Y Eksenleri',
    toggleMargin: 'Kırmızı kenar',
    toggleBoldLines: 'Belirgin çizgi',
    primaryTemplates: 'İlkokul Ders Şablonları (1 tık)',
    tplNumLine10: 'Sayı Doğrusu 0–10',
    tplNumLine20: 'Sayı Doğrusu 0–20',
    tplNumHouse: 'Sayı Evi',
    tplClock: 'Öğretim Saati',
    tplCols2: '2 Sütun',
    tplCols3: '3 Sütun',
    tplVenn: 'Venn Şeması',
    clearTemplatesBtn: 'Şablonu kaldır',
    importPdf: 'PDF Aç',
    exportPdf: 'PDF Kaydet',
    saveLesson: 'Kaydet (.onote)',
    openLesson: 'Aç (.onote)',
    classroomSend: 'Google Classroom',
    classroomQuickDesc: 'Ders notunu PDF olarak kaydet ve tarayıcıda Google Classroom aç:',
    classroomQuickBtn: 'PDF Kaydet & Classroom Aç',
    classroomDirectTitle: 'Derse Doğrudan Yayınla (Google Workspace)',
    classroomSignIn: 'Google ile Giriş (45 dk)',
    classroomSignOut: 'Çıkış Yap',
    classroomPublishBtn: 'Seçili derse yayınla',
    classroomPublishedOk: 'Ders notu Google Classroom akışına yüklendi!',
    classroomPrintFriendly: 'Yazdırma / okuma dostu beyaz arka plan',
    classroomAutoLogoutNote: 'Ortak tahta koruması: oturum yalnızca RAM üzerinde tutulur ve 45 dk sonra kapanır.',
    splitBoard: 'Tahtayı Böl (Öğrenciler)',
    splitOff: 'Tam tahta',
    split2: '2 Öğrenci',
    split3: '3 Öğrenci',
    studentZone: 'Öğrenci',
    ruler: 'Cetvel',
    protractor: 'İletki',
    compass: 'Pergel',
    timer: 'Zamanlayıcı',
    spotlight: 'Spot Işığı',
    curtain: 'Perde',
    randomPicker: 'Rastgele Öğrenci',
    swapDockSide: 'Yön değiştir',
    enterTextPrompt: 'Metin veya formül girin:',
    cropInstruction: 'Tahtaya aktarmak istediğiniz alanı seçin (İptal: ESC)',
    updateReady: 'Güncelle',
    checkUpdates: 'Güncellemeleri denetle',
    upToDateMsg: 'OpenNote zaten en güncel sürümde!',
    updateConfirmPrompt: 'Yeni OpenNote sürümü şimdi yüklensin mi? (Mevcut ders otomatik kaydedilir; ~3 sn içinde yeniden başlar)',
    updatingMsg: 'Güncelleme indiriliyor (~2.3 MB)...',
    capturePageBtn: '+Sayfa',
    capturePageSaved: 'Sayfa ders notuna eklendi!',
    quickPdfBtn: 'PDF',
    eraserPartial: 'Kısmi (Hassas)',
    eraserWhole: 'Tam çizgi',
    palmErase: 'Avuç içi silgi',
    pdfPageRangePrompt: 'PDF {n} sayfa içeriyor. Açılacak sayfaları girin (örn: 1-10 veya 45-48):',
    exitApp: 'Çıkış',
    newLesson: 'Yeni ders',
    newLessonConfirm: 'Emin misiniz? Tekrar dokunun',
    newLessonDone: 'Temiz tahta hazır!',
    clearScreenInk: 'Temizle',
    pdfSelectPages: 'PDF Sayfaları ({n})',
    pdfImportAll: 'Tümü',
    pdfImportBtn: 'Sayfaları aç',
    licensePersonalFree: 'Kişisel • Ücretsiz',
    licenseEvalDays: 'Kurumsal deneme • {n} gün',
    licenseOrgRequired: 'Kurumsal lisans gerekli',
    licenseExpired: 'Lisans süresi doldu',
    licenseLifetime: 'Ömür boyu',
    licenseInvalidKey: 'Geçersiz lisans anahtarı!',
    licenseKeyPlaceholder: 'ON1.... lisans anahtarını girin',
    licenseActivated: 'Lisans etkinleştirildi:',
    licenseRevoked: 'Lisans iptal edildi',
    licenseOverLimit: 'Tahta limiti aşıldı ({a}/{m})',
  },
};

export function t(lang: LanguageCode, key: keyof TranslationSet): string {
  return TRANSLATIONS[lang]?.[key] ?? TRANSLATIONS.ro[key];
}
