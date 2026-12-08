/**
 * BinPackager Pro — CEP Panel Controller (Premiere Pro)
 */
(function () {
  "use strict";

  var nodeRequire = (typeof cep_node !== "undefined" && cep_node.require)
    ? cep_node.require
    : (typeof require === "function" ? require : null);

  var csInterface = new CSInterface();
  var path = nodeRequire ? nodeRequire("path") : null;
  var os = nodeRequire ? nodeRequire("os") : null;
  var fs = nodeRequire ? nodeRequire("fs") : null;
  var childProcess = nodeRequire ? nodeRequire("child_process") : null;

  function cleanCepFsPath(raw) {
    if (!raw) return "";
    var s = String(raw);
    if (s.indexOf("file://") === 0) {
      s = s.replace(/^file:\/\//i, "");
      // Windows file:///C:/... -> C:/...
      if (/^\/[A-Za-z]:\//.test(s)) {
        s = s.slice(1);
      }
    }
    try {
      s = decodeURIComponent(s);
    } catch (eDec) {}
    return s;
  }

  var packagerCore = (typeof window !== "undefined" && window.BinPackagerCore) ? window.BinPackagerCore : null;
  var coreLoadError = "";

  if (!packagerCore && nodeRequire && path) {
    var candidates = [];
    try {
      var extRoot = cleanCepFsPath(csInterface.getSystemPath(CSInterface.SystemPath.EXTENSION));
      if (extRoot) candidates.push(path.join(extRoot, "js", "packager-core.js"));
    } catch (e1) {}
    try {
      var htmlFile = cleanCepFsPath(window.location.href || window.location.pathname);
      if (htmlFile) candidates.push(path.join(path.dirname(htmlFile), "js", "packager-core.js"));
    } catch (e2) {}
    if (typeof __dirname === "string") {
      candidates.push(path.join(__dirname, "packager-core.js"));
    }

    for (var ci = 0; ci < candidates.length; ci++) {
      try {
        packagerCore = nodeRequire(candidates[ci]);
        if (packagerCore) break;
      } catch (eCand) {
        coreLoadError = eCand.message || String(eCand);
      }
    }
  }

  // Application State
  var state = {
    scanData: null,
    currentPlan: null,
    collapsedPaths: {},
    packageNameManuallyEdited: false,
    isPackaging: false,
    abortSignal: null,
    lastResult: null
  };

  // DOM References
  var el = {
    projectSubtitle: document.getElementById("projectSubtitle"),
    btnRefresh: document.getElementById("btnRefresh"),
    unsavedBanner: document.getElementById("unsavedBanner"),
    offlineBanner: document.getElementById("offlineBanner"),
    offlineBannerText: document.getElementById("offlineBannerText"),
    folderModeGroup: document.getElementById("folderModeGroup"),
    chkUseMediaSubfolder: document.getElementById("chkUseMediaSubfolder"),
    chkCreateEmptyBins: document.getElementById("chkCreateEmptyBins"),
    rowCreateEmptyBins: document.getElementById("rowCreateEmptyBins"),
    selScopeMode: document.getElementById("selScopeMode"),
    seqChecklistContainer: document.getElementById("seqChecklistContainer"),
    rowTrimUnused: document.getElementById("rowTrimUnused"),
    chkTrimUnused: document.getElementById("chkTrimUnused"),
    inpDestDir: document.getElementById("inpDestDir"),
    btnBrowse: document.getElementById("btnBrowse"),
    inpPackageName: document.getElementById("inpPackageName"),
    diskInfoRow: document.getElementById("diskInfoRow"),
    diskInfoText: document.getElementById("diskInfoText"),
    chkImageSequences: document.getElementById("chkImageSequences"),
    chkSidecars: document.getElementById("chkSidecars"),
    chkMogrtMedia: document.getElementById("chkMogrtMedia"),
    chkCollectAep: document.getElementById("chkCollectAep"),
    chkCollectFonts: document.getElementById("chkCollectFonts"),
    chkProxies: document.getElementById("chkProxies"),
    chkDuplicateBins: document.getElementById("chkDuplicateBins"),
    chkScratchDisks: document.getElementById("chkScratchDisks"),
    btnExpandAll: document.getElementById("btnExpandAll"),
    btnCollapseAll: document.getElementById("btnCollapseAll"),
    statFiles: document.getElementById("statFiles"),
    statSize: document.getElementById("statSize"),
    statBins: document.getElementById("statBins"),
    statOffline: document.getElementById("statOffline"),
    treeMetaNotes: document.getElementById("treeMetaNotes"),
    treeViewport: document.getElementById("treeViewport"),
    resultCard: document.getElementById("resultCard"),
    resultSummaryText: document.getElementById("resultSummaryText"),
    btnRevealFinder: document.getElementById("btnRevealFinder"),
    btnOpenReport: document.getElementById("btnOpenReport"),
    progressWrap: document.getElementById("progressWrap"),
    progressLabel: document.getElementById("progressLabel"),
    progressPct: document.getElementById("progressPct"),
    progressFill: document.getElementById("progressFill"),
    progressSub: document.getElementById("progressSub"),
    btnPackage: document.getElementById("btnPackage"),
    btnCancel: document.getElementById("btnCancel")
  };

  function evalHost(expr) {
    return new Promise(function (resolve, reject) {
      csInterface.evalScript(expr, function (raw) {
        if (!raw || raw === "EvalScript error.") {
          return reject(new Error("Premiere ExtendScript yanıt vermedi."));
        }
        try {
          var parsed = JSON.parse(raw);
          if (!parsed.ok) {
            return reject(new Error(parsed.error || "Bilinmeyen Premiere hatası."));
          }
          resolve(parsed.data);
        } catch (err) {
          reject(new Error("Yanıt ayrıştırılamadı: " + String(raw).slice(0, 140)));
        }
      });
    });
  }

  function escapeForJSXString(s) {
    return String(s || "")
      .replace(/\\/g, "\\\\")
      .replace(/"/g, '\\"')
      .replace(/\n/g, "\\n")
      .replace(/\r/g, "\\r");
  }

  function getSelectedFolderMode() {
    var checked = document.querySelector('input[name="folderMode"]:checked');
    return checked ? checked.value : "premiere_bins";
  }

  function getSelectedSequenceIds() {
    var boxes = el.seqChecklistContainer.querySelectorAll('input[type="checkbox"]:checked');
    var ids = [];
    for (var i = 0; i < boxes.length; i++) {
      ids.push(boxes[i].value);
    }
    return ids;
  }

  function collectUserOptions() {
    return {
      destinationBaseDir: el.inpDestDir.value.trim(),
      packageName: el.inpPackageName.value.trim(),
      folderMode: getSelectedFolderMode(),
      useMediaSubfolder: el.chkUseMediaSubfolder.checked,
      mediaSubfolderName: "Media",
      rootMediaFolderName: "_Root_Media",
      scopeMode: el.selScopeMode.value,
      selectedSequenceIds: getSelectedSequenceIds(),
      includeProxies: el.chkProxies.checked,
      includeImageSequences: el.chkImageSequences.checked,
      includeSidecars: el.chkSidecars.checked,
      includeMogrtMedia: el.chkMogrtMedia.checked,
      collectAfterEffectsProjects: el.chkCollectAep.checked,
      collectFonts: el.chkCollectFonts.checked,
      createEmptyBins: el.chkCreateEmptyBins.checked,
      duplicateAcrossBins: el.chkDuplicateBins.checked,
      normalizeScratchDisks: el.chkScratchDisks.checked,
      trimUnusedFromPackagedPrproj: el.selScopeMode.value !== "all" && el.chkTrimUnused.checked
    };
  }

  function renderSequenceChecklist() {
    if (!state.scanData || !Array.isArray(state.scanData.sequences)) {
      el.seqChecklistContainer.innerHTML = "<div class='empty-state'>Projede sekans bulunamadı.</div>";
      return;
    }
    var seqs = state.scanData.sequences;
    if (seqs.length === 0) {
      el.seqChecklistContainer.innerHTML = "<div class='empty-state'>Projede sekans bulunamadı.</div>";
      return;
    }

    var html = "";
    for (var i = 0; i < seqs.length; i++) {
      var sq = seqs[i];
      var checkedAttr = sq.isActive ? "checked" : "";
      var activeBadge = sq.isActive ? " <code>Aktif</code>" : "";
      html +=
        '<label class="check-row">' +
        '<input type="checkbox" class="seq-chk" value="' + sq.id.replace(/"/g, "&quot;") + '" ' + checkedAttr + ' />' +
        "<span>" + escapeHtml(sq.name) + activeBadge + "</span>" +
        "</label>";
    }
    el.seqChecklistContainer.innerHTML = html;

    var inputs = el.seqChecklistContainer.querySelectorAll(".seq-chk");
    for (var k = 0; k < inputs.length; k++) {
      inputs[k].addEventListener("change", rebuildPlanAndRender);
    }
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function countFoldersInTree(node, isRoot) {
    if (!node || node.kind !== "folder") return 0;
    var count = isRoot ? 0 : 1;
    if (Array.isArray(node.children)) {
      for (var i = 0; i < node.children.length; i++) {
        count += countFoldersInTree(node.children[i], false);
      }
    }
    return count;
  }

  function renderTreeDom(node, pathPrefix, depth) {
    var container = document.createElement("div");
    var nodeKey = pathPrefix ? (pathPrefix + "/" + node.name) : node.name;
    var isCollapsed = Boolean(state.collapsedPaths[nodeKey]);

    var row = document.createElement("div");
    row.className = "tree-node-row";
    row.style.paddingLeft = (depth * 14 + 4) + "px";

    if (node.kind === "folder") {
      row.className += " tree-folder-row";
      var caret = document.createElement("span");
      caret.className = "tree-caret";
      caret.textContent = isCollapsed ? "▸" : "▾";
      row.appendChild(caret);

      var fIcon = document.createElement("span");
      fIcon.className = "tree-icon";
      fIcon.textContent = isCollapsed ? "📁" : "📂";
      row.appendChild(fIcon);

      var fName = document.createElement("span");
      fName.className = "tree-name";
      fName.textContent = node.name;
      row.appendChild(fName);

      var fSize = document.createElement("span");
      fSize.className = "tree-size";
      fSize.textContent = node.fileCount + " dosya · " + packagerCore.formatBytesHuman(node.sizeBytes);
      row.appendChild(fSize);

      row.addEventListener("click", function () {
        state.collapsedPaths[nodeKey] = !state.collapsedPaths[nodeKey];
        renderCurrentTreeOnly();
      });

      container.appendChild(row);

      if (!isCollapsed && Array.isArray(node.children)) {
        for (var i = 0; i < node.children.length; i++) {
          container.appendChild(renderTreeDom(node.children[i], nodeKey, depth + 1));
        }
      }
    } else if (node.kind === "prproj") {
      row.className += " tree-prproj";
      var spacerP = document.createElement("span");
      spacerP.className = "tree-caret";
      row.appendChild(spacerP);

      var pIcon = document.createElement("span");
      pIcon.className = "tree-icon";
      pIcon.textContent = "🎬";
      row.appendChild(pIcon);

      var pName = document.createElement("span");
      pName.className = "tree-name";
      pName.textContent = node.name;
      row.appendChild(pName);

      var pBadge = document.createElement("span");
      pBadge.className = "tree-badge";
      pBadge.textContent = "Proje Dosyası";
      row.appendChild(pBadge);

      container.appendChild(row);
    } else {
      var spacerF = document.createElement("span");
      spacerF.className = "tree-caret";
      row.appendChild(spacerF);

      var fileIcon = document.createElement("span");
      fileIcon.className = "tree-icon";
      fileIcon.textContent = node.role === "proxy" ? "⚡" : (node.role === "mogrt" ? "✨" : "📄");
      row.appendChild(fileIcon);

      var fileName = document.createElement("span");
      fileName.className = "tree-name";
      fileName.textContent = node.name;
      row.appendChild(fileName);

      if (node.renamedOnCollision) {
        var cBadge = document.createElement("span");
        cBadge.className = "tree-badge tree-badge-warn";
        cBadge.textContent = "Çakışma Çözüldü";
        row.appendChild(cBadge);
      }

      var fileSize = document.createElement("span");
      fileSize.className = "tree-size";
      fileSize.textContent = packagerCore.formatBytesHuman(node.sizeBytes);
      row.appendChild(fileSize);

      container.appendChild(row);
    }

    return container;
  }

  function renderCurrentTreeOnly() {
    el.treeViewport.innerHTML = "";
    if (!state.currentPlan || !state.currentPlan.tree) {
      el.treeViewport.innerHTML = '<div class="empty-state">Önizlenecek medya bulunamadı.</div>';
      return;
    }
    el.treeViewport.appendChild(renderTreeDom(state.currentPlan.tree, "", 0));
  }

  function rebuildPlanAndRender() {
    if (!packagerCore) {
      el.btnPackage.disabled = true;
      el.treeViewport.innerHTML =
        '<div class="empty-state">Node.js paketleme çekirdeği yüklenemedi' +
        (coreLoadError ? (": " + escapeHtml(coreLoadError)) : ".") +
        "</div>";
      return;
    }
    if (!state.scanData) {
      el.treeViewport.innerHTML = '<div class="empty-state">Açık bir Premiere Pro projesi bulunamadı.</div>';
      el.btnPackage.disabled = true;
      return;
    }

    var opts = collectUserOptions();
    el.rowCreateEmptyBins.classList.toggle("hidden", opts.folderMode === "media_type");
    el.seqChecklistContainer.classList.toggle("hidden", opts.scopeMode !== "selected_sequences");
    el.rowTrimUnused.classList.toggle("hidden", opts.scopeMode === "all");

    var plan = packagerCore.buildPackagePlan(state.scanData, opts);
    state.currentPlan = plan;

    // Banners
    el.unsavedBanner.classList.toggle("hidden", plan.isProjectSaved);
    if (plan.stats.offlineCount > 0) {
      el.offlineBanner.classList.remove("hidden");
      var listHtml = "";
      var maxPreview = Math.min(plan.offlineItems.length, 25);
      for (var oi = 0; oi < maxPreview; oi++) {
        var offIt = plan.offlineItems[oi];
        var binLabel = (offIt.binPath && offIt.binPath.length > 0) ? (offIt.binPath.join(" / ") + " → ") : "";
        listHtml +=
          "<div class='offline-item'>" +
          "<div><strong>" + escapeHtml(binLabel + offIt.name) + "</strong></div>" +
          "<div class='offline-path'>" + escapeHtml(offIt.mediaPath) + "</div>" +
          "</div>";
      }
      if (plan.offlineItems.length > maxPreview) {
        listHtml += "<div class='offline-more'>… ve " + (plan.offlineItems.length - maxPreview) + " dosya daha</div>";
      }
      el.offlineBannerText.innerHTML =
        "<details class='offline-details'>" +
        "<summary><strong>" + plan.stats.offlineCount + " adet diskte bulunamayan (Offline) dosya</strong> — ayrıntıları gör ▾</summary>" +
        "<div class='offline-list'>" + listHtml + "</div>" +
        "</details>";
    } else {
      el.offlineBanner.classList.add("hidden");
    }

    // Stats
    el.statFiles.textContent = String(plan.stats.totalFiles);
    el.statSize.textContent = packagerCore.formatBytesHuman(plan.stats.totalBytes);
    el.statBins.textContent = String(countFoldersInTree(plan.tree, true));
    el.statOffline.textContent = String(plan.stats.offlineCount);

    // Notes
    var notes = [];
    if (plan.stats.deduplicatedRefsCount > 0) {
      notes.push(plan.stats.deduplicatedRefsCount + " mükerrer Bin referansı tekilleştirildi");
    }
    if (plan.stats.collisionRenamedCount > 0) {
      notes.push(plan.stats.collisionRenamedCount + " aynı isimli farklı kart dosyası yeniden adlandırıldı");
    }
    if (plan.stats.countsByRole.mogrt > 0) {
      notes.push(plan.stats.countsByRole.mogrt + " MOGRT kapsül medyası eklendi");
    }
    if (plan.stats.aepFilesCount > 0 && opts.collectAfterEffectsProjects) {
      notes.push(plan.stats.aepFilesCount + " After Effects (.aep) projesi iç bağlı medyalarıyla toplanacak");
    }
    if (plan.stats.countsByRole.sequence_frame > 0) {
      notes.push((plan.stats.countsByRole.sequence_frame + 1) + " kare görüntü dizisi algılandı");
    }

    if (notes.length > 0) {
      el.treeMetaNotes.textContent = "ℹ️ " + notes.join(" · ");
      el.treeMetaNotes.classList.remove("hidden");
    } else {
      el.treeMetaNotes.classList.add("hidden");
    }

    // Disk Space Indicator
    if (opts.destinationBaseDir && plan.stats.freeDiskBytes !== null) {
      el.diskInfoRow.classList.remove("hidden");
      var enough = plan.stats.freeDiskBytes > plan.stats.totalBytes * 1.03;
      el.diskInfoRow.classList.toggle("insufficient", !enough);
      el.diskInfoText.textContent = enough
        ? ("Hedef disk boş alan: " + packagerCore.formatBytesHuman(plan.stats.freeDiskBytes) + " (Yeterli)")
        : ("⚠️ Yetersiz disk alanı! Gereken: " + packagerCore.formatBytesHuman(plan.stats.totalBytes) + ", Boş: " + packagerCore.formatBytesHuman(plan.stats.freeDiskBytes));
    } else {
      el.diskInfoRow.classList.add("hidden");
    }

    renderCurrentTreeOnly();

    var canRun = Boolean(
      !state.isPackaging &&
      plan.isProjectSaved &&
      opts.destinationBaseDir &&
      (plan.stats.freeDiskBytes === null || plan.stats.freeDiskBytes > plan.stats.totalBytes)
    );
    el.btnPackage.disabled = !canRun;
  }

  async function refreshProjectScan() {
    el.projectSubtitle.textContent = "Premiere Pro projesi taranıyor…";
    try {
      var data = await evalHost("BinPackagerHost.scanProject()");
      state.scanData = data;

      var seqInfo = data.activeSequenceName ? (" · Aktif: " + data.activeSequenceName) : "";
      el.projectSubtitle.textContent = data.projectName + seqInfo;

      if (!state.packageNameManuallyEdited) {
        var cleanBase = String(data.projectName || "Project").replace(/\.prproj$/i, "");
        el.inpPackageName.value = packagerCore
          ? packagerCore.sanitizeSegment(cleanBase + "_Packaged", "Project_Packaged")
          : (cleanBase + "_Packaged");
      }

      if (!el.inpDestDir.value && data.projectPath && path) {
        el.inpDestDir.value = path.dirname(data.projectPath);
      }

      renderSequenceChecklist();
      rebuildPlanAndRender();
    } catch (err) {
      state.scanData = null;
      el.projectSubtitle.textContent = err.message || "Proje açık değil";
      el.treeViewport.innerHTML = '<div class="empty-state">' + escapeHtml(err.message || "Açık bir Premiere projesi bulunamadı.") + "</div>";
      el.btnPackage.disabled = true;
    }
  }

  async function handleBrowseFolder() {
    var initialDir = el.inpDestDir.value.trim() || (os ? os.homedir() : "");
    // Prefer non-blocking CEP native file dialog when available
    if (typeof cep !== "undefined" && cep.fs && typeof cep.fs.showOpenDialogEx === "function") {
      var res = cep.fs.showOpenDialogEx(false, true, "Paketleme Hedef Klasörünü Seçin", initialDir);
      if (res && res.err === 0 && res.data && res.data.length > 0 && res.data[0]) {
        el.inpDestDir.value = res.data[0];
        saveLocalPrefs();
        rebuildPlanAndRender();
        return;
      }
      if (res && res.err === 0) return; // User cancelled cleanly
    }

    // Fallback to ExtendScript Folder.selectDialog
    try {
      var picked = await evalHost('BinPackagerHost.browseFolder("Paketleme hedef klasörünü seçin")');
      if (picked && !picked.cancelled && picked.path) {
        el.inpDestDir.value = picked.path;
        saveLocalPrefs();
        rebuildPlanAndRender();
      }
    } catch (err) {
      alert(err.message);
    }
  }

  async function handleRunPackage() {
    if (state.isPackaging) return;
    el.resultCard.classList.add("hidden");

    state.isPackaging = true;
    state.abortSignal = { aborted: false };
    el.btnPackage.disabled = true;
    el.btnCancel.classList.remove("hidden");
    el.progressWrap.classList.remove("hidden");
    el.progressFill.style.width = "2%";
    el.progressPct.textContent = "2%";
    el.progressLabel.textContent = "Proje kaydediliyor ve son durum doğrulanıyor…";
    el.progressSub.textContent = "";

    var tempTrimmedPrprojPath = null;

    try {
      // 1. Save open Premiere project so .prproj XML on disk has latest bin hierarchy & edits
      await evalHost("BinPackagerHost.saveProject()");

      // 2. Re-scan fresh state after save
      var freshScan = await evalHost("BinPackagerHost.scanProject()");
      state.scanData = freshScan;
      var opts = collectUserOptions();
      var plan = packagerCore.buildPackagePlan(freshScan, opts);
      state.currentPlan = plan;
      renderCurrentTreeOnly();

      // Check if package directory already exists and is non-empty — offer smart resume!
      if (fs && fs.existsSync(plan.packageRootDir) && fs.readdirSync(plan.packageRootDir).length > 0) {
        var resumeOk = confirm(
          "Hedef paket klasörü zaten mevcut ve içinde dosyalar var:\n" +
          plan.packageRootDir +
          "\n\nAynı boyuttaki mevcut dosyaları atlayıp kaldığı yerden devam etmek ve .prproj dosyasını oluşturmak ister misiniz?"
        );
        if (!resumeOk) {
          throw new Error('İşlem iptal edildi. Farklı bir "Paket Klasör Adı" seçebilirsiniz.');
        }
        plan.options.allowNonEmptyDestination = true;
        plan.options.skipExistingSameSize = true;
      }

      // 3. Optional: If user requested trimming unused items from the packaged .prproj copy
      if (opts.trimUnusedFromPackagedPrproj && os && path) {
        el.progressLabel.textContent = "Temizlenmiş .prproj kopyası hazırlanıyor…";
        tempTrimmedPrprojPath = path.join(os.tmpdir(), "bp_clean_" + Date.now() + ".prproj");
        var keepIdsPipe = plan.keptNodeIds.join("|");
        await evalHost(
          'BinPackagerHost.createTrimmedProjectCopy("' +
          escapeForJSXString(tempTrimmedPrprojPath) + '", "' +
          escapeForJSXString(keepIdsPipe) + '", ' +
          (opts.createEmptyBins ? "false" : "true") + ")"
        );
      }

      // 4. Execute high-speed verified copy + surgical .prproj XML path rewrite + AE .aep collection
      var resolvedExtRoot = cleanCepFsPath(csInterface.getSystemPath(CSInterface.SystemPath.EXTENSION));
      var summary = await packagerCore.executePackagePlan(plan, {
        abortSignal: state.abortSignal,
        extensionRootDir: resolvedExtRoot,
        sourcePrprojOverride: tempTrimmedPrprojPath || plan.sourcePrprojPath,
        onProgress: function (p) {
          el.progressFill.style.width = p.percent + "%";
          el.progressPct.textContent = p.percent + "%";
          if (p.phase === "rewriting_prproj") {
            el.progressLabel.textContent = ".prproj medya bağlantıları yeni klasörlere güncelleniyor…";
            el.progressSub.textContent = p.currentFile || plan.prprojFileName;
          } else if (p.phase === "collecting_aep") {
            el.progressLabel.textContent = "After Effects (.aep) bağlı medyaları toplanıyor…";
            el.progressSub.textContent = p.currentFile || "";
          } else if (p.phase === "collecting_fonts") {
            el.progressLabel.textContent = "Projede kullanılan fontlar (_Fonts/) toplanıyor…";
            el.progressSub.textContent = p.currentFile || "";
          } else if (p.phase === "completed") {
            el.progressLabel.textContent = "Tamamlandı!";
            el.progressSub.textContent = "";
          } else {
            el.progressLabel.textContent = "Kopyalanıyor (" + p.fileIndex + "/" + p.totalFiles + ")";
            el.progressSub.textContent =
              p.currentFile + " · " +
              packagerCore.formatBytesHuman(p.copiedBytes) + " / " +
              packagerCore.formatBytesHuman(p.totalBytes);
          }
        }
      });

      state.lastResult = summary;
      var aeNoteHtml = "";
      if (summary.aeSummary && summary.aeSummary.requestedCount > 0) {
        if (summary.aeSummary.collectedCount > 0) {
          aeNoteHtml =
            "<br/>🎞️ <strong>" + summary.aeSummary.collectedCount + " After Effects (.aep)</strong> projesinden <strong>" +
            summary.aeSummary.copiedAssets + " bağlı medya (" + packagerCore.formatBytesHuman(summary.aeSummary.copiedBytes) +
            ")</strong> toplandı.";
        }
        if (summary.aeSummary.warning) {
          aeNoteHtml += "<br/>⚠️ AE Notu: " + escapeHtml(summary.aeSummary.warning);
        }
      }
      var fontNoteHtml = "";
      if (summary.fontSummary && summary.fontSummary.detectedCount > 0) {
        fontNoteHtml =
          "<br/>🔤 <strong>" + summary.fontSummary.copiedCount + " font dosyası</strong> <code>_Fonts/</code> klasörüne eklendi" +
          (summary.fontSummary.unmatchedFonts && summary.fontSummary.unmatchedFonts.length > 0
            ? (" (" + summary.fontSummary.unmatchedFonts.length + " Adobe Fonts / bulut font listelendi)")
            : "") + ".";
      }
      el.resultSummaryText.innerHTML =
        "<strong>" + summary.copiedFiles + " dosya (" + packagerCore.formatBytesHuman(summary.copiedBytes) + ")</strong> Premiere klasör yapısına göre paketlendi ve <strong>" +
        summary.rewrittenMediaBlocks + " medya bağı</strong> <code>.prproj</code> içinde güncellendi." +
        aeNoteHtml + fontNoteHtml + "<br/>Konum: <code>" +
        escapeHtml(summary.packageRootDir) + "</code>";
      el.resultCard.classList.remove("hidden");
    } catch (err) {
      alert("Paketleme Hatası:\n" + (err.message || String(err)));
    } finally {
      if (tempTrimmedPrprojPath && fs && fs.existsSync(tempTrimmedPrprojPath)) {
        try { fs.unlinkSync(tempTrimmedPrprojPath); } catch (eClean) {}
      }
      state.isPackaging = false;
      state.abortSignal = null;
      el.btnCancel.classList.add("hidden");
      el.progressWrap.classList.add("hidden");
      rebuildPlanAndRender();
    }
  }

  function revealInFinder(targetPath) {
    if (!targetPath || !childProcess) return;
    if (process.platform === "darwin") {
      childProcess.execFile("open", ["-R", targetPath]);
    } else if (process.platform === "win32") {
      childProcess.execFile("explorer.exe", ["/select,", targetPath]);
    }
  }

  function openReportFile(reportPath) {
    if (!reportPath || !childProcess) return;
    if (process.platform === "darwin") {
      childProcess.execFile("open", [reportPath]);
    } else if (process.platform === "win32") {
      childProcess.execFile("cmd.exe", ["/c", "start", "", reportPath]);
    }
  }

  function saveLocalPrefs() {
    try {
      localStorage.setItem("binpackager_prefs_v1", JSON.stringify({
        destDir: el.inpDestDir.value.trim(),
        folderMode: getSelectedFolderMode(),
        useMediaSubfolder: el.chkUseMediaSubfolder.checked,
        createEmptyBins: el.chkCreateEmptyBins.checked,
        includeProxies: el.chkProxies.checked,
        includeImageSequences: el.chkImageSequences.checked,
        includeSidecars: el.chkSidecars.checked,
        includeMogrtMedia: el.chkMogrtMedia.checked,
        collectAfterEffectsProjects: el.chkCollectAep.checked,
        collectFonts: el.chkCollectFonts.checked,
        duplicateAcrossBins: el.chkDuplicateBins.checked,
        normalizeScratchDisks: el.chkScratchDisks.checked
      }));
    } catch (e) {}
  }

  function loadLocalPrefs() {
    try {
      var raw = localStorage.getItem("binpackager_prefs_v1");
      if (!raw) return;
      var p = JSON.parse(raw);
      if (p.destDir) el.inpDestDir.value = p.destDir;
      if (p.folderMode) {
        var r = document.querySelector('input[name="folderMode"][value="' + p.folderMode + '"]');
        if (r) r.checked = true;
        syncModeActiveVisuals();
      }
      if (typeof p.useMediaSubfolder === "boolean") el.chkUseMediaSubfolder.checked = p.useMediaSubfolder;
      if (typeof p.createEmptyBins === "boolean") el.chkCreateEmptyBins.checked = p.createEmptyBins;
      if (typeof p.includeProxies === "boolean") el.chkProxies.checked = p.includeProxies;
      if (typeof p.includeImageSequences === "boolean") el.chkImageSequences.checked = p.includeImageSequences;
      if (typeof p.includeSidecars === "boolean") el.chkSidecars.checked = p.includeSidecars;
      if (typeof p.includeMogrtMedia === "boolean") el.chkMogrtMedia.checked = p.includeMogrtMedia;
      if (typeof p.collectAfterEffectsProjects === "boolean") el.chkCollectAep.checked = p.collectAfterEffectsProjects;
      if (typeof p.collectFonts === "boolean") el.chkCollectFonts.checked = p.collectFonts;
      if (typeof p.duplicateAcrossBins === "boolean") el.chkDuplicateBins.checked = p.duplicateAcrossBins;
      if (typeof p.normalizeScratchDisks === "boolean") el.chkScratchDisks.checked = p.normalizeScratchDisks;
    } catch (e) {}
  }

  function syncModeActiveVisuals() {
    var labels = el.folderModeGroup.querySelectorAll(".mode-option");
    var val = getSelectedFolderMode();
    for (var i = 0; i < labels.length; i++) {
      labels[i].classList.toggle("active", labels[i].getAttribute("data-mode") === val);
    }
  }

  function setAllCollapsed(collapsed) {
    state.collapsedPaths = {};
    if (collapsed && state.currentPlan && state.currentPlan.tree) {
      function mark(node, prefix, depth) {
        var key = prefix ? (prefix + "/" + node.name) : node.name;
        if (node.kind === "folder" && depth >= 1) {
          state.collapsedPaths[key] = true;
        }
        if (Array.isArray(node.children)) {
          for (var i = 0; i < node.children.length; i++) {
            mark(node.children[i], key, depth + 1);
          }
        }
      }
      mark(state.currentPlan.tree, "", 0);
    }
    renderCurrentTreeOnly();
  }

  function bindEvents() {
    el.btnRefresh.addEventListener("click", refreshProjectScan);
    el.btnBrowse.addEventListener("click", handleBrowseFolder);
    el.btnPackage.addEventListener("click", handleRunPackage);

    el.btnCancel.addEventListener("click", function () {
      if (state.abortSignal) {
        state.abortSignal.aborted = true;
        el.progressLabel.textContent = "İptal ediliyor…";
      }
    });

    el.btnRevealFinder.addEventListener("click", function () {
      if (state.lastResult) revealInFinder(state.lastResult.packagedPrprojPath);
    });

    el.btnOpenReport.addEventListener("click", function () {
      if (state.lastResult) openReportFile(state.lastResult.reportPath);
    });

    el.btnExpandAll.addEventListener("click", function () { setAllCollapsed(false); });
    el.btnCollapseAll.addEventListener("click", function () { setAllCollapsed(true); });

    var modeRadios = document.querySelectorAll('input[name="folderMode"]');
    for (var i = 0; i < modeRadios.length; i++) {
      modeRadios[i].addEventListener("change", function () {
        syncModeActiveVisuals();
        saveLocalPrefs();
        rebuildPlanAndRender();
      });
    }

    var checkboxes = [
      el.chkUseMediaSubfolder, el.chkCreateEmptyBins, el.chkTrimUnused,
      el.chkImageSequences, el.chkSidecars, el.chkMogrtMedia, el.chkCollectAep, el.chkCollectFonts,
      el.chkProxies, el.chkDuplicateBins, el.chkScratchDisks
    ];
    for (var c = 0; c < checkboxes.length; c++) {
      checkboxes[c].addEventListener("change", function () {
        saveLocalPrefs();
        rebuildPlanAndRender();
      });
    }

    el.selScopeMode.addEventListener("change", rebuildPlanAndRender);

    el.inpDestDir.addEventListener("input", function () {
      saveLocalPrefs();
      rebuildPlanAndRender();
    });

    el.inpPackageName.addEventListener("input", function () {
      state.packageNameManuallyEdited = true;
      rebuildPlanAndRender();
    });
  }

  // Initialize
  loadLocalPrefs();
  bindEvents();
  refreshProjectScan();
})();
