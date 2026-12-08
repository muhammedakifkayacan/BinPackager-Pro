/* eslint-disable no-var */
/**
 * BinPackager Pro — After Effects (.aep) Linked Footage Collector (ES3 ExtendScript)
 * Opens each packaged .aep project silently, collects all linked FileSource footage
 * (preserving AE's internal folder hierarchy & image sequences), relinks via item.replace(),
 * and saves the self-contained .aep into the package directory.
 *
 * Expects global variable `__BP_AE_MANIFEST_PATH` pointing to a JSON manifest file.
 */
(function () {
  function escJson(s) {
    var str = String(s);
    var out = '"';
    for (var i = 0; i < str.length; i++) {
      var ch = str.charAt(i);
      var code = str.charCodeAt(i);
      if (ch === '"') out += '\\"';
      else if (ch === "\\") out += "\\\\";
      else if (ch === "\n") out += "\\n";
      else if (ch === "\r") out += "\\r";
      else if (ch === "\t") out += "\\t";
      else if (code < 32) {
        var hex = code.toString(16);
        while (hex.length < 4) hex = "0" + hex;
        out += "\\u" + hex;
      } else {
        out += ch;
      }
    }
    return out + '"';
  }

  function toJson(val) {
    if (val === null || typeof val === "undefined") return "null";
    var t = typeof val;
    if (t === "boolean") {
      if (val) return "true";
      return "false";
    }
    if (t === "number") {
      if (isFinite(val)) return String(val);
      return "null";
    }
    if (t === "string") return escJson(val);
    if (Object.prototype.toString.call(val) === "[object Array]") {
      var a = [];
      for (var i = 0; i < val.length; i++) a.push(toJson(val[i]));
      return "[" + a.join(",") + "]";
    }
    if (t === "object") {
      var o = [];
      for (var k in val) {
        if (Object.prototype.hasOwnProperty.call(val, k) && typeof val[k] !== "undefined" && typeof val[k] !== "function") {
          o.push(escJson(k) + ":" + toJson(val[k]));
        }
      }
      return "{" + o.join(",") + "}";
    }
    return "null";
  }

  function sanitizeSeg(raw, fallback) {
    var fb = fallback || "Folder";
    if (!raw) return fb;
    var s = String(raw).replace(/^\s+|\s+$/g, "");
    s = s.replace(/[\/\\:*?"<>|]/g, "-");
    s = s.replace(/\s+/g, " ");
    s = s.replace(/[. ]+$/g, "");
    if (!s || s === "." || s === "..") return fb;
    return s;
  }

  function ensureFolderTree(folderPath) {
    var f = new Folder(folderPath);
    if (!f.exists) {
      f.create();
    }
    return f;
  }

  function getAeBinSegments(item) {
    var segs = [];
    var curr = null;
    try { curr = item.parentFolder; } catch (e) { curr = null; }
    var guard = 0;
    while (curr && curr !== app.project.rootFolder && guard < 32) {
      segs.unshift(sanitizeSeg(curr.name, "Folder"));
      try { curr = curr.parentFolder; } catch (eP) { break; }
      guard++;
    }
    return segs;
  }

  function isImageSeqExt(fileName) {
    var dot = fileName.lastIndexOf(".");
    if (dot === -1) return false;
    var ext = fileName.slice(dot).toLowerCase();
    return (
      ext === ".png" || ext === ".jpg" || ext === ".jpeg" ||
      ext === ".tif" || ext === ".tiff" || ext === ".exr" ||
      ext === ".dpx" || ext === ".tga" || ext === ".bmp" || ext === ".cin"
    );
  }

  function allocateDestFile(destDirObj, fileName, claimedMap, srcKey) {
    var safeName = sanitizeSeg(fileName, "asset");
    var dot = safeName.lastIndexOf(".");
    var stem = dot > 0 ? safeName.slice(0, dot) : safeName;
    var ext = dot > 0 ? safeName.slice(dot) : "";

    var baseKey = (destDirObj.fsName + "/" + safeName).toLowerCase();
    if (!claimedMap[baseKey] || claimedMap[baseKey] === srcKey) {
      claimedMap[baseKey] = srcKey;
      return new File(destDirObj.fsName + "/" + safeName);
    }

    var n = 2;
    while (n < 10000) {
      var suffix = n < 10 ? ("0" + n) : String(n);
      var cand = stem + "_" + suffix + ext;
      var cKey = (destDirObj.fsName + "/" + cand).toLowerCase();
      if (!claimedMap[cKey] || claimedMap[cKey] === srcKey) {
        claimedMap[cKey] = srcKey;
        return new File(destDirObj.fsName + "/" + cand);
      }
      n++;
    }
    return new File(destDirObj.fsName + "/" + safeName);
  }

  function collectImageSequence(firstFile, destParentDir, itemName, claimedMap) {
    var name = decodeURI(firstFile.name);
    var dot = name.lastIndexOf(".");
    if (dot === -1) return null;
    var ext = name.slice(dot);
    var base = name.slice(0, dot);
    var m = /^(.*?)(\d{1,8})$/.exec(base);
    if (!m) return null;

    var prefix = m[1];
    var srcFolder = firstFile.parent;
    if (!srcFolder || !srcFolder.exists) return null;

    var entries = srcFolder.getFiles();
    var frames = [];
    var lowerExt = ext.toLowerCase();
    for (var i = 0; i < entries.length; i++) {
      if (!(entries[i] instanceof File)) continue;
      var fn = decodeURI(entries[i].name);
      if (fn.length <= ext.length) continue;
      if (fn.slice(fn.length - ext.length).toLowerCase() !== lowerExt) continue;
      var fb = fn.slice(0, fn.length - ext.length);
      if (fb.indexOf(prefix) !== 0) continue;
      var tail = fb.slice(prefix.length);
      if (/^\d+$/.test(tail)) {
        frames.push(entries[i]);
      }
    }

    if (frames.length <= 1) return null;
    frames.sort(function (a, b) {
      return decodeURI(a.name).localeCompare(decodeURI(b.name));
    });

    var parentName = srcFolder ? decodeURI(srcFolder.name) : "";
    var seqFolderName = sanitizeSeg(parentName || String(itemName || prefix).replace(/\.[^.]+$/, ""), "Sequence");
    var seqDir = ensureFolderTree(destParentDir.fsName + "/" + seqFolderName);
    var firstDest = null;
    var totalBytes = 0;

    for (var k = 0; k < frames.length; k++) {
      var frameFile = frames[k];
      var destFrame = allocateDestFile(seqDir, decodeURI(frameFile.name), claimedMap, frameFile.fsName.toLowerCase());
      if (!destFrame.exists || destFrame.length !== frameFile.length) {
        frameFile.copy(destFrame.fsName);
      }
      totalBytes += frameFile.length;
      if (k === 0) firstDest = destFrame;
    }

    return {
      firstDestFile: firstDest,
      frameCount: frames.length,
      totalBytes: totalBytes
    };
  }

  function writeResultFile(resultPath, obj) {
    var outFile = new File(resultPath);
    outFile.encoding = "UTF-8";
    outFile.open("w");
    outFile.write(toJson(obj));
    outFile.close();
  }

  var manifestPath = typeof __BP_AE_MANIFEST_PATH !== "undefined" ? __BP_AE_MANIFEST_PATH : "";
  if (!manifestPath) return;

  var manifestFile = new File(manifestPath);
  if (!manifestFile.exists) return;
  manifestFile.encoding = "UTF-8";
  manifestFile.open("r");
  var manifestRaw = manifestFile.read();
  manifestFile.close();

  // Manifest is generated locally by BinPackager Pro Node.js core
  var manifest = eval("(" + manifestRaw + ")");
  var resultPath = manifest.resultPath;
  var jobs = manifest.jobs || [];

  var prevProjectPath = "";
  var hadUnsavedChanges = false;
  try {
    if (app.project) {
      hadUnsavedChanges = Boolean(app.project.dirty);
      if (app.project.file && app.project.file.exists) {
        prevProjectPath = app.project.file.fsName;
      }
    }
  } catch (ePrev) {}

  if (hadUnsavedChanges) {
    writeResultFile(resultPath, {
      ok: false,
      error: "After Effects'te kaydedilmemiş bir proje açık. Lütfen önce AE projesini kaydedin veya kapatın."
    });
    return;
  }

  var results = [];
  var dialogsSuppressed = false;

  try {
    app.beginSuppressDialogs();
    dialogsSuppressed = true;

    for (var j = 0; j < jobs.length; j++) {
      var job = jobs[j];
      var jobRes = {
        srcAep: job.srcAep,
        destAep: job.destAep,
        footageDir: job.footageDir,
        ok: false,
        copiedAssets: 0,
        copiedBytes: 0,
        missingAssets: [],
        usedFonts: [],
        error: ""
      };

      try {
        var srcFile = new File(job.srcAep);
        if (!srcFile.exists) {
          throw new Error("Kaynak .aep bulunamadı: " + job.srcAep);
        }

        app.open(srcFile);

        var footageRoot = ensureFolderTree(job.footageDir);
        var copiedBySrcKey = {};
        var claimedMap = {};

        for (var i = 1; i <= app.project.numItems; i++) {
          var item = app.project.item(i);
          if (!(item instanceof FootageItem)) continue;
          if (!(item.mainSource instanceof FileSource)) continue;
          if (!item.file) continue;

          if (!item.file.exists) {
            jobRes.missingAssets.push(item.file.fsName);
            continue;
          }

          var srcKey = item.file.fsName.toLowerCase();
          var binSegs = getAeBinSegments(item);
          var targetDirPath = footageRoot.fsName;
          for (var b = 0; b < binSegs.length; b++) {
            targetDirPath += "/" + binSegs[b];
          }
          var targetDir = ensureFolderTree(targetDirPath);

          var isSeq = false;
          try {
            isSeq = (!item.mainSource.isStill) && isImageSeqExt(decodeURI(item.file.name));
          } catch (eSeq) {}

          if (isSeq) {
            if (!copiedBySrcKey[srcKey]) {
              var seqInfo = collectImageSequence(item.file, targetDir, item.name, claimedMap);
              if (seqInfo && seqInfo.firstDestFile) {
                copiedBySrcKey[srcKey] = { file: seqInfo.firstDestFile, isSequence: true };
                jobRes.copiedAssets += seqInfo.frameCount;
                jobRes.copiedBytes += seqInfo.totalBytes;
              }
            }
            if (copiedBySrcKey[srcKey]) {
              try {
                item.replaceWithSequence(copiedBySrcKey[srcKey].file, false);
              } catch (eRepSeq) {}
            }
          } else {
            if (!copiedBySrcKey[srcKey]) {
              var destAsset = allocateDestFile(targetDir, decodeURI(item.file.name), claimedMap, srcKey);
              if (!destAsset.exists || destAsset.length !== item.file.length) {
                item.file.copy(destAsset.fsName);
              }
              copiedBySrcKey[srcKey] = { file: destAsset, isSequence: false };
              jobRes.copiedAssets += 1;
              jobRes.copiedBytes += item.file.length;
            }
            try {
              item.replace(copiedBySrcKey[srcKey].file);
            } catch (eRep) {}
          }

          // Also collect proxy attached inside AE if present
          try {
            if (item.proxySource && item.proxySource instanceof FileSource && item.proxySource.file && item.proxySource.file.exists) {
              var pKey = item.proxySource.file.fsName.toLowerCase();
              if (!copiedBySrcKey[pKey]) {
                var pDir = ensureFolderTree(footageRoot.fsName + "/_AE_Proxies");
                var pDest = allocateDestFile(pDir, decodeURI(item.proxySource.file.name), claimedMap, pKey);
                if (!pDest.exists || pDest.length !== item.proxySource.file.length) {
                  item.proxySource.file.copy(pDest.fsName);
                }
                copiedBySrcKey[pKey] = { file: pDest, isSequence: false };
                jobRes.copiedAssets += 1;
                jobRes.copiedBytes += item.proxySource.file.length;
              }
              item.setProxy(copiedBySrcKey[pKey].file);
            }
          } catch (eProxy) {}
        }

        // Collect PostScript font names used in any TextLayer across all compositions
        var seenFonts = {};
        for (var c = 1; c <= app.project.numItems; c++) {
          var comp = app.project.item(c);
          if (!(comp instanceof CompItem)) continue;
          for (var l = 1; l <= comp.numLayers; l++) {
            var layer = comp.layer(l);
            if (layer instanceof TextLayer) {
              try {
                var textProp = layer.property("Source Text");
                if (textProp) {
                  var td = textProp.value;
                  if (td && td.font) {
                    var fName = String(td.font);
                    if (fName && !seenFonts[fName]) {
                      seenFonts[fName] = true;
                      jobRes.usedFonts.push(fName);
                    }
                  }
                }
              } catch (eFont) {}
            }
          }
        }

        var destAepFile = new File(job.destAep);
        ensureFolderTree(destAepFile.parent.fsName);
        app.project.save(destAepFile);
        app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES);
        jobRes.ok = true;
      } catch (jobErr) {
        jobRes.error = jobErr.toString();
        try { app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES); } catch (eCl) {}
      }

      results.push(jobRes);
    }

    // Reopen user's previous AE project if one was open
    if (prevProjectPath) {
      try {
        var prevF = new File(prevProjectPath);
        if (prevF.exists) app.open(prevF);
      } catch (eReopen) {}
    }

    writeResultFile(resultPath, {
      ok: true,
      aeVersion: String(app.version || ""),
      results: results
    });
  } catch (fatalErr) {
    writeResultFile(resultPath, {
      ok: false,
      error: fatalErr.toString(),
      results: results
    });
  } finally {
    if (dialogsSuppressed) {
      try { app.endSuppressDialogs(false); } catch (eSup) {}
    }
  }
})();
