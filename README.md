# BinPackager Pro — Premiere Pro Bin-Aware Project Packager

**[Türkçe](#türkçe) · [English](#english) · [العربية](#العربية)**

> **Premiere Bin Yapısı = Disk Klasör Yapısı** · **Premiere Bins = Disk Folders** · **مجلدات Premiere = مجلدات القرص**  
> Adobe Premiere Pro (v14.0–2027+ / CEP 9–12) için açık kaynak, %100 çevrimdışı ve ücretsiz gelişmiş proje paketleme eklentisi (**macOS & Windows**).

---

## Türkçe

Adobe Premiere Pro'nun dahili **Project Manager (Collect Files)** özelliği tüm medyaları tek bir düz klasörün içine yığar ve proje içi klasör (Bin) düzeninizi kaybeder. **BinPackager Pro**, Premiere Pro Project panelindeki **Bin ve alt klasör hiyerarşisini diskte birebir koruyarak** projenizi paketleyen, ardından paketlenen `.prproj` dosyasının içindeki tüm medya bağlantılarını otomatik olarak yeni klasörlere güncelleyen yerel bir CEP uzantısıdır.

### Öne Çıkan Özellikler
- **Premiere Bin Yapısını Birebir Koruma:** Project panelindeki klasör ve alt klasör ağacını (`01_Çekimler/A_Kamera/Röportaj` vb.) hedef paket klasöründe aynı düzenle oluşturur.
- **3 Klasörleme Modu:** *Premiere Klasör (Bin) Yapısı*, *Bin Yapısı + Medya Türü (`Video/Audio/Images`)* ve *Sadece Medya Türüne Göre*. İsteğe bağlı `Media/` alt klasörü ve boş Bin oluşturma desteği.
- **Cerrahi `.prproj` Yol Güncelleme (Sıfır Link Media):** Açık çalışma projenize dokunmadan, paketlenen `.prproj` gzip-XML dosyasındaki `<FilePath>`, `<ActualMediaFilePath>`, `<RelativePath>` ve `<ScratchDiskSettings>` (`SameAsProject`) alanlarını günceller; paket başka diske veya bilgisayara taşındığında eksiksiz açılır.
- **Akıllı Kapsam Filtresi (Nested & Multicam Destekli):** *Tüm Proje*, *Sadece Kullanılan Medyalar*, *Sadece Aktif Sekans* veya *Seçili Sekanslar* — iç içe geçmiş Nested ve Multicam sekanslardaki kaynak medyaları otomatik algılar.
- **Çakışma Koruması & Tekilleştirme:** Farklı kamera kartlarından gelen aynı isimli klipler (`Card1/C0001.MP4` ve `Card2/C0001.MP4`) aynı Bin içindeyse üzerine yazmaz; ikincisini `C0001_02.MP4` olarak kaydedip `.prproj` içinde doğru klibe bağlar.
- **Tam Prodüksiyon Medya Desteği:** **After Effects Dynamic Link (`.aep`) iç bağlı medyalarını otomatik paketleme** (`<AepAdı> (Footage)` + `item.replace()`), **Kullanılan Fontları Paketleme** (`_Fonts/` + `Kullanilan_Fontlar.txt`), **Image Sequence** (`.png`, `.exr`, `.dpx` vb. tüm kareler), kamera yan dosyaları (`.xmp`, `.braw.sidecar`, parçalı `.R3D`), **Proxy** dosyaları (`_Proxies/<BinYolu>`), **MOGRT** kapsül medyaları (`_Motion_Graphics_Media`), canlı klasör ağacı önizlemesi ve `Paket_Raporu.html`.

### Kolay Kurulum
1. Bu depoyu indirin (**Code → Download ZIP** veya `git clone`).
2. **macOS:** Klasör içindeki **`Kurulum_Mac.command`** dosyasına çift tıklayın (gerekirse sağ tık → *Aç*; CEP `PlayerDebugMode` ayarını açar ve eklentiyi otomatik kurar).
3. **Windows (10/11):** Klasör içindeki **`Kurulum_Windows.bat`** dosyasına çift tıklayın.
4. Premiere Pro'yu yeniden başlatıp **`Window > Extensions > BinPackager Pro`** menüsünden paneli açın.

### Kullanım
1. Projenizi Premiere Pro'da kaydedin (`Cmd+S` / `Ctrl+S`) ve **BinPackager Pro** panelini açın.
2. Klasörleme düzenini (*Premiere Klasör (Bin) Yapısı*), paketleme kapsamını ve hedef klasörü seçin.
3. **Canlı Paket Klasör Önizlemesi** üzerinden oluşacak klasör ağacını ve toplam boyutu kontrol edin.
4. **`Projeyi Paketle`** butonuna basın; işlem tamamlandığında paket klasörünü doğrudan Finder/Explorer'da açabilirsiniz.

---

## English

Adobe Premiere Pro's built-in **Project Manager (Collect Files)** dumps every media asset flat into a single folder, destroying your carefully organized Bin hierarchy. **BinPackager Pro** is an open-source, 100% offline Adobe CEP extension for **macOS & Windows** that packages your project **while mirroring your exact Premiere Pro Bin & sub-bin structure on disk** and rewriting all `.prproj` media paths automatically.

### Key Features
- **Exact Premiere Bin Mirroring:** Recreates your Project panel Bin & nested sub-bin hierarchy (`01_Footage/A_Cam/Interviews`, etc.) directly inside the packaged folder.
- **3 Organization Modes:** *Premiere Bin Hierarchy*, *Bins + Media Type (`Video/Audio/Images`)*, or *Media Type Only*, plus optional `Media/` subfolder wrapping and empty Bin template creation.
- **Surgical `.prproj` Path Rewriting (Zero Relink Dialogs):** Leaves your active working project untouched while updating `<FilePath>`, `<ActualMediaFilePath>`, `<RelativePath>`, and `<ScratchDiskSettings>` (`SameAsProject`) inside the packaged gzipped `.prproj` XML so it opens cleanly on any drive or computer.
- **Smart Scope Filtering (Nested & Multicam Aware):** Package *All Project Media*, *Used Media Only*, *Active Sequence Only*, or *Selected Sequences*—recursively resolving media inside nested and multicam sequences.
- **Filename Collision Protection & Deduplication:** When two different camera cards share a filename (`Card1/C0001.MP4` and `Card2/C0001.MP4`) in the same Bin, the second file is safely disambiguated (`C0001_02.MP4`) and linked to its exact `<Media>` entry in `.prproj`.
- **Full Production Asset Support:** Automatically collects **After Effects Dynamic Link (`.aep`) internal linked footage** (`<AepName> (Footage)` with relinking via AE), **Used Fonts** (`_Fonts/` + `Kullanilan_Fontlar.txt` for Premiere & AE text layers), **Image Sequences** (all numbered frames), camera sidecars (`.xmp`, `.braw.sidecar`, spanned `.R3D`), **Proxies** (`_Proxies/<BinPath>`), hidden **MOGRT** capsule media (`_Motion_Graphics_Media`), live folder tree preview, and an HTML summary report (`Paket_Raporu.html`).

### Easy Installation
1. Download this repository (**Code → Download ZIP** or `git clone`).
2. **macOS:** Double-click **`Kurulum_Mac.command`** (or right-click → *Open*; enables CEP `PlayerDebugMode` and installs into Adobe CEP `extensions`).
3. **Windows (10/11):** Double-click **`Kurulum_Windows.bat`**.
4. Restart Premiere Pro and open **`Window > Extensions > BinPackager Pro`**.

### Usage
1. Save your project in Premiere Pro (`Cmd+S` / `Ctrl+S`) and open **BinPackager Pro**.
2. Choose your folder organization mode, scope filter, and destination directory.
3. Inspect the generated folder structure and total size in the **Live Folder Tree Preview**.
4. Click **`Projeyi Paketle`** and reveal the portable package folder or HTML report when finished.

---

## العربية

تقوم ميزة **Project Manager (Collect Files)** المدمجة في Adobe Premiere Pro بجمع جميع ملفات الوسائط داخل مجلد واحد مسطّح دون الحفاظ على ترتيب المجلدات (Bins) داخل المشروع. **BinPackager Pro** هي إضافة CEP مفتوحة المصدر ومجانية وتعمل **100% دون اتصال بالإنترنت** على نظامي **macOS وWindows**، تقوم بحزم مشروعك **مع الحفاظ الكامل على بنية المجلدات والمجلدات الفرعية كما هي منظمة داخل Premiere Pro** وتحديث روابط الوسائط داخل ملف `.prproj` تلقائياً.

### المميزات الرئيسية
- **مطابقة كاملة لبنية مجلدات Premiere (Bins):** إنشاء نفس هيكل المجلدات والمجلدات الفرعية الموجودة في لوحة المشروع مباشرةً على القرص.
- **3 أنماط للتنظيم:** *بنية مجلدات Premiere كما هي*، أو *المجلدات + نوع الوسائط (`Video/Audio/Images`)*، أو *حسب نوع الوسائط فقط*، مع خيار وضعها داخل مجلد `Media/` وإنشاء المجلدات الفارغة.
- **تحديث دقيق لمسارات `.prproj` (دون نوافذ Link Media):** يتم تحديث وسوم `<FilePath>` و`<ActualMediaFilePath>` و`<RelativePath>` وإعدادات `ScratchDiskSettings` (`SameAsProject`) داخل ملف `.prproj` المحزوم دون تعديل مشروعك المفتوح، ليفتح المشروع بسلاسة على أي جهاز أو قرص آخر.
- **تصفية ذكية للنطاق (مع دعم Nested وMulticam):** حزم *كامل المشروع*، أو *الوسائط المستخدمة فقط*، أو *التسلسل النشط فقط*، أو *تسلسلات محددة* مع تتبع تلقائي للمقاطع داخل التسلسلات المتداخلة.
- **حماية من تعارض الأسماء ومنع التكرار:** عند وجود ملفين بنفس الاسم من بطاقتي كاميرا مختلفتين داخل نفس المجلد (`Card1/C0001.MP4` و`Card2/C0001.MP4`)، يتم إعادة تسمية الثاني تلقائياً (`C0001_02.MP4`) وربطه بالمقطع الصحيح في `.prproj`.
- **دعم شامل لملفات الإنتاج:** جمع تلقائي للوسائط المرتبطة داخل مشاريع **After Effects (`.aep`)** عبر Dynamic Link (`<AepName> (Footage)`), وجمع **الخطوط المستخدمة** (`_Fonts/`), ودعم تسلسلات الصور (**Image Sequences**)، وملفات الكاميرا المرافقة (`.xmp` و`.braw.sidecar` و`.R3D`)، وملفات **Proxy**، ووسائط قوالب **MOGRT**، مع معاينة حية لشجرة المجلدات وتقرير HTML نهائي.

### التثبيت السهل
1. قم بتنزيل المستودع (**Code → Download ZIP** أو عبر `git clone`).
2. **macOS:** انقر نقراً مزدوجاً على **`Kurulum_Mac.command`** (لتفعيل `PlayerDebugMode` وتثبيت الإضافة تلقائياً).
3. **Windows (10/11):** انقر نقراً مزدوجاً على **`Kurulum_Windows.bat`**.
4. أعد تشغيل Premiere Pro وافتح اللوحة من **`Window > Extensions > BinPackager Pro`**.

### طريقة الاستخدام
1. احفظ مشروعك داخل Premiere Pro (`Cmd+S` / `Ctrl+S`) ثم افتح لوحة **BinPackager Pro**.
2. اختر نمط تنظيم المجلدات ونطاق الحزم ومجلد الوجهة.
3. راجع شجرة المجلدات والحجم الإجمالي في المعاينة الحية قبل البدء.
4. اضغط على **`Projeyi Paketle`** لإنشاء الحزمة المحمولة مع تقرير كامل.

---

## Tests & License

```bash
node tests/packager.test.js
```

Licensed under the [MIT License](./LICENSE).
