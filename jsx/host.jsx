/* eslint-disable no-var */
/**
 * BinPackager Pro — Premiere Pro ExtendScript Host (ES3 Compatible)
 * Traverses Project Bins, Sequences (including Nested/Multicam), Media & Proxy Paths.
 */

var BinPackagerHost = (function () {
  function escapeJsonString(str) {
    var s = String(str);
    var out = '"';
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i);
      var code = s.charCodeAt(i);
      if (ch === '"') {
        out += '\\"';
      } else if (ch === "\\") {
        out += "\\\\";
      } else if (ch === "\b") {
        out += "\\b";
      } else if (ch === "\f") {
        out += "\\f";
      } else if (ch === "\n") {
        out += "\\n";
      } else if (ch === "\r") {
        out += "\\r";
      } else if (ch === "\t") {
        out += "\\t";
      } else if (code < 32) {
        var hex = code.toString(16);
        while (hex.length < 4) {
          hex = "0" + hex;
        }
        out += "\\u" + hex;
      } else {
        out += ch;
      }
    }
    return out + '"';
  }

  function isArray(val) {
    return Object.prototype.toString.call(val) === "[object Array]";
  }

  function jsonStringify(val) {
    if (val === null || typeof val === "undefined") {
      return "null";
    }
    var t = typeof val;
    if (t === "boolean") {
      if (val) return "true";
      return "false";
    }
    if (t === "number") {
      if (isFinite(val)) return String(val);
      return "null";
    }
    if (t === "string") {
      return escapeJsonString(val);
    }
    if (isArray(val)) {
      var arrParts = [];
      for (var i = 0; i < val.length; i++) {
        arrParts.push(jsonStringify(val[i]));
      }
      return "[" + arrParts.join(",") + "]";
    }
    if (t === "object") {
      var objParts = [];
      for (var k in val) {
        if (Object.prototype.hasOwnProperty.call(val, k)) {
          if (typeof val[k] !== "undefined" && typeof val[k] !== "function") {
            objParts.push(escapeJsonString(k) + ":" + jsonStringify(val[k]));
          }
        }
      }
      return "{" + objParts.join(",") + "}";
    }
    return "null";
  }

  function okResult(data) {
    return jsonStringify({ ok: true, data: data });
  }

  function errResult(message) {
    return jsonStringify({ ok: false, error: String(message) });
  }

  function getItemTypeName(item) {
    var t = -1;
    try {
      t = item.type;
    } catch (e) {
      return "unknown";
    }
    if (t === 1) return "clip";
    if (t === 2) return "bin";
    if (t === 3) return "root";
    if (t === 4) return "file";
    return "unknown";
  }

  function isSequenceItem(item) {
    try {
      if (item && item.isSequence && item.isSequence()) {
        return true;
      }
    } catch (e) {}
    return false;
  }

  function getChildCount(item) {
    if (!item) return 0;
    try {
      var children = item.children;
      if (!children) return 0;
      var n = children.numItems;
      if (typeof n === "number" && n > 0) return n;
    } catch (e) {}
    return 0;
  }

  function hasChildrenCollection(item) {
    if (!item) return false;
    try {
      return Boolean(item.children && typeof item.children.numItems === "number");
    } catch (e) {
      return false;
    }
  }

  function getChildAt(item, index) {
    try {
      return item.children[index] || null;
    } catch (e) {
      return null;
    }
  }

  function getNodeId(item) {
    try {
      if (item && item.nodeId !== undefined && item.nodeId !== null) {
        return String(item.nodeId);
      }
    } catch (e) {}
    return "";
  }

  function normalizeMediaPath(rawPath) {
    if (!rawPath) return "";
    return String(rawPath);
  }

  function normalizeProjectPath(rawPath) {
    if (!rawPath) return "";
    var s = String(rawPath);
    if (!s) return "";
    try {
      var f = new File(s);
      if (f && f.fsName) {
        return String(f.fsName);
      }
    } catch (e) {}
    return s;
  }

  function isSeqImagePath(p) {
    if (!p) return false;
    var s = String(p);
    var dot = s.lastIndexOf(".");
    if (dot === -1) return false;
    var ext = s.slice(dot).toLowerCase();
    return (
      ext === ".png" || ext === ".jpg" || ext === ".jpeg" ||
      ext === ".tif" || ext === ".tiff" || ext === ".exr" ||
      ext === ".dpx" || ext === ".tga" || ext === ".bmp" || ext === ".cin"
    );
  }

  function detectPremiereImageSequence(item, mediaPath) {
    if (!isSeqImagePath(mediaPath)) return false;
    var metaXml = "";
    try {
      if (item.getProjectMetadata) {
        metaXml = String(item.getProjectMetadata() || "");
      }
    } catch (eMeta) {}

    if (metaXml) {
      // Premiere tags single photos as "Still Image", whereas imported Image Sequences are tagged "Video"
      if (metaXml.indexOf(">Still Image<") !== -1) {
        return false;
      }
      if (metaXml.indexOf(">Video<") !== -1 || /Column\.Intrinsic\.MediaTimebase[^>]*>[^<]*fps/i.test(metaXml)) {
        return true;
      }
    }

    try {
      if (item.getFootageInterpretation) {
        var interp = item.getFootageInterpretation();
        if (interp && typeof interp.frameRate === "number" && interp.frameRate >= 1 && interp.frameRate <= 240) {
          return true;
        }
      }
    } catch (eInterp) {}

    return false;
  }

  function collectDirectTrackNodeIds(seq) {
    var map = {};
    if (!seq) return map;

    var trackGroups = [];
    try {
      if (seq.videoTracks) trackGroups.push(seq.videoTracks);
    } catch (eV) {}
    try {
      if (seq.audioTracks) trackGroups.push(seq.audioTracks);
    } catch (eA) {}

    for (var g = 0; g < trackGroups.length; g++) {
      var tracks = trackGroups[g];
      var numTracks = 0;
      try {
        numTracks = tracks.numTracks || 0;
      } catch (eNT) {
        numTracks = 0;
      }
      for (var t = 0; t < numTracks; t++) {
        var track = null;
        try {
          track = tracks[t];
        } catch (eTr) {
          track = null;
        }
        if (!track || !track.clips) continue;
        var numClips = 0;
        try {
          numClips = track.clips.numItems || 0;
        } catch (eNC) {
          numClips = 0;
        }
        for (var c = 0; c < numClips; c++) {
          try {
            var trackItem = track.clips[c];
            if (trackItem && trackItem.projectItem) {
              var nid = getNodeId(trackItem.projectItem);
              if (nid) {
                map[nid] = true;
              }
            }
          } catch (eCl) {}
        }
      }
    }
    return map;
  }

  function ping() {
    try {
      if (!app || !app.project) {
        return okResult({ hasProject: false, version: String(app.version || "") });
      }
      var projPath = "";
      try {
        projPath = normalizeProjectPath(app.project.path);
      } catch (eP) {}
      return okResult({
        hasProject: true,
        version: String(app.version || ""),
        projectName: String(app.project.name || ""),
        projectPath: projPath
      });
    } catch (err) {
      return errResult("Premiere bağlantısı kontrol edilemedi: " + err.toString());
    }
  }

  function browseFolder(promptText) {
    try {
      var folder = Folder.selectDialog(promptText || "Paketleme klasörünü seçin");
      if (!folder) {
        return okResult({ cancelled: true, path: "" });
      }
      return okResult({ cancelled: false, path: String(folder.fsName) });
    } catch (err) {
      return errResult("Klasör seçici açılamadı: " + err.toString());
    }
  }

  function saveProject() {
    try {
      if (!app || !app.project) {
        return errResult("Açık bir Premiere Pro projesi bulunamadı.");
      }
      var currentPath = "";
      try {
        currentPath = normalizeProjectPath(app.project.path);
      } catch (eP) {}
      if (!currentPath || currentPath.toLowerCase().indexOf(".prproj") === -1) {
        return errResult("Proje henüz diske kaydedilmemiş. Lütfen önce Premiere Pro'da Cmd+S / Ctrl+S ile projeyi kaydedin.");
      }
      app.project.save();
      return okResult({
        saved: true,
        projectPath: normalizeProjectPath(app.project.path),
        projectName: String(app.project.name || "")
      });
    } catch (err) {
      return errResult("Proje kaydedilirken hata oluştu: " + err.toString());
    }
  }

  function scanProject() {
    try {
      if (!app || !app.project || !app.project.rootItem) {
        return errResult("Açık bir Premiere Pro projesi bulunamadı.");
      }

      var project = app.project;
      var projectPath = "";
      try {
        projectPath = normalizeProjectPath(project.path);
      } catch (ePath) {}

      var isSaved = Boolean(projectPath && projectPath.toLowerCase().indexOf(".prproj") !== -1);

      var activeSeqId = "";
      var activeSeqName = "";
      try {
        if (project.activeSequence) {
          activeSeqId = String(project.activeSequence.sequenceID || "");
          activeSeqName = String(project.activeSequence.name || "");
        }
      } catch (eAct) {}

      // 1. Collect all sequences and build direct usage maps + nested sequence lookup
      var sequences = [];
      var seqDirectNodes = {};
      var seqByItemNodeId = {};
      var numSeqs = 0;
      try {
        numSeqs = project.sequences ? project.sequences.numSequences : 0;
      } catch (eNS) {
        numSeqs = 0;
      }

      for (var s = 0; s < numSeqs; s++) {
        var seq = project.sequences[s];
        if (!seq) continue;
        var seqId = String(seq.sequenceID || ("seq_" + s));
        var seqItemNodeId = "";
        try {
          if (seq.projectItem) {
            seqItemNodeId = getNodeId(seq.projectItem);
          }
        } catch (eSPI) {}

        var vCount = 0;
        var aCount = 0;
        try { vCount = seq.videoTracks ? seq.videoTracks.numTracks : 0; } catch (evc) {}
        try { aCount = seq.audioTracks ? seq.audioTracks.numTracks : 0; } catch (eac) {}

        sequences.push({
          id: seqId,
          name: String(seq.name || ("Sequence " + (s + 1))),
          nodeId: seqItemNodeId,
          videoTracks: vCount,
          audioTracks: aCount,
          isActive: seqId === activeSeqId
        });

        seqDirectNodes[seqId] = collectDirectTrackNodeIds(seq);
        if (seqItemNodeId) {
          seqByItemNodeId[seqItemNodeId] = seqId;
        }
      }

      // 2. Transitively expand nested/multicam sequence references per sequence
      var itemUsedInSeqs = {}; // nodeId -> array of sequenceIDs
      function expandSequenceUsage(rootSeqId, currentSeqId, visited) {
        if (visited[currentSeqId]) return;
        visited[currentSeqId] = true;
        var direct = seqDirectNodes[currentSeqId];
        if (!direct) return;
        for (var nid in direct) {
          if (Object.prototype.hasOwnProperty.call(direct, nid)) {
            if (!itemUsedInSeqs[nid]) {
              itemUsedInSeqs[nid] = [];
            }
            var already = false;
            for (var u = 0; u < itemUsedInSeqs[nid].length; u++) {
              if (itemUsedInSeqs[nid][u] === rootSeqId) {
                already = true;
                break;
              }
            }
            if (!already) {
              itemUsedInSeqs[nid].push(rootSeqId);
            }
            // If this item is itself a nested sequence, recurse into its tracks!
            if (seqByItemNodeId[nid]) {
              expandSequenceUsage(rootSeqId, seqByItemNodeId[nid], visited);
            }
          }
        }
      }

      for (var si = 0; si < sequences.length; si++) {
        expandSequenceUsage(sequences[si].id, sequences[si].id, {});
      }

      // 3. Walk Project RootItem recursively to capture exact Bin hierarchy & items
      var bins = [];
      var items = [];

      function copyArray(arr) {
        var c = [];
        for (var i = 0; i < arr.length; i++) c.push(arr[i]);
        return c;
      }

      function walkContainer(container, currentBinPath) {
        var count = getChildCount(container);
        for (var i = 0; i < count; i++) {
          var child = getChildAt(container, i);
          if (!child) continue;

          var typeName = getItemTypeName(child);
          var childName = String(child.name || "Untitled");
          var childNodeId = getNodeId(child);

          if (typeName === "bin") {
            // Skip Smart/Search bins that expose no real children collection
            if (!hasChildrenCollection(child)) {
              continue;
            }
            var nextBinPath = copyArray(currentBinPath);
            nextBinPath.push(childName);

            bins.push({
              nodeId: childNodeId,
              name: childName,
              binPath: nextBinPath,
              directChildCount: getChildCount(child)
            });

            walkContainer(child, nextBinPath);
          } else {
            var isSeq = isSequenceItem(child);
            var kind = typeName;
            if (isSeq) {
              kind = "sequence";
            }

            var mediaPath = "";
            if (!isSeq) {
              try {
                if (child.getMediaPath) {
                  mediaPath = normalizeMediaPath(child.getMediaPath());
                }
              } catch (eMP) {}
            }

            var hasProxy = false;
            var proxyPath = "";
            if (!isSeq) {
              try {
                if (child.hasProxy && child.hasProxy()) {
                  hasProxy = true;
                }
              } catch (eHP) {}
              if (hasProxy) {
                try {
                  if (child.getProxyPath) {
                    proxyPath = normalizeMediaPath(child.getProxyPath());
                  }
                } catch (ePP) {}
              }
            }

            var isOffline = false;
            try {
              if (child.isOffline && child.isOffline()) {
                isOffline = true;
              }
            } catch (eOff) {}

            var treePath = "";
            try {
              treePath = String(child.treePath || "");
            } catch (eTP) {}

            var isImgSeq = false;
            if (!isSeq && mediaPath) {
              isImgSeq = detectPremiereImageSequence(child, mediaPath);
            }

            var usedSeqs = itemUsedInSeqs[childNodeId] ? itemUsedInSeqs[childNodeId] : [];

            items.push({
              nodeId: childNodeId,
              name: childName,
              kind: kind,
              isSequence: isSeq,
              isImageSequence: isImgSeq,
              binPath: copyArray(currentBinPath),
              treePath: treePath,
              mediaPath: mediaPath,
              hasProxy: hasProxy,
              proxyPath: proxyPath,
              isOffline: isOffline,
              usedInSequenceIds: usedSeqs
            });
          }
        }
      }

      walkContainer(project.rootItem, []);

      return okResult({
        projectName: String(project.name || "Untitled.prproj"),
        projectPath: projectPath,
        isSaved: isSaved,
        activeSequenceId: activeSeqId,
        activeSequenceName: activeSeqName,
        sequences: sequences,
        bins: bins,
        items: items
      });
    } catch (err) {
      return errResult("Proje taranırken hata oluştu: " + err.toString());
    }
  }

  /**
   * Optional clean-project helper: creates a copy via saveAs, deletes unused media items
   * (keeping sequences & kept nodeIds), saves, and reopens the user's original project.
   */
  function createTrimmedProjectCopy(destPrprojPath, keepNodeIdsPipeSeparated, removeEmptyBinsFlag) {
    try {
      if (!app || !app.project) {
        return errResult("Açık bir proje yok.");
      }
      var origPath = normalizeProjectPath(app.project.path);
      if (!origPath) {
        return errResult("Önce orijinal projeyi kaydedin.");
      }

      var keepMap = {};
      var parts = String(keepNodeIdsPipeSeparated || "").split("|");
      for (var p = 0; p < parts.length; p++) {
        if (parts[p]) keepMap[parts[p]] = true;
      }

      // Save original first so zero work is lost
      app.project.save();

      // SaveAs into packaged destination
      var destFile = new File(destPrprojPath);
      app.project.saveAs(destFile.fsName);

      // Collect removable items into a temporary bin and delete the bin cleanly
      var toRemove = [];
      function findRemovable(container) {
        var count = getChildCount(container);
        for (var i = 0; i < count; i++) {
          var child = getChildAt(container, i);
          if (!child) continue;
          var t = getItemTypeName(child);
          if (t === "bin") {
            if (hasChildrenCollection(child)) {
              findRemovable(child);
            }
          } else {
            var isSeq = isSequenceItem(child);
            var nid = getNodeId(child);
            if (!isSeq && !keepMap[nid]) {
              toRemove.push(child);
            }
          }
        }
      }

      findRemovable(app.project.rootItem);

      var removedCount = 0;
      if (toRemove.length > 0) {
        var trashBin = null;
        try {
          trashBin = app.project.rootItem.createBin("__bp_temp_cleanup__");
        } catch (eTB) {}
        if (trashBin) {
          for (var r = 0; r < toRemove.length; r++) {
            try {
              toRemove[r].moveBin(trashBin);
              removedCount++;
            } catch (eMv) {}
          }
          try {
            trashBin.deleteBin();
          } catch (eDel) {}
        }
      }

      if (removeEmptyBinsFlag) {
        function cleanEmptyBins(container) {
          var cCount = getChildCount(container);
          for (var b = cCount - 1; b >= 0; b--) {
            var ch = getChildAt(container, b);
            if (!ch) continue;
            if (getItemTypeName(ch) === "bin" && hasChildrenCollection(ch)) {
              cleanEmptyBins(ch);
              if (getChildCount(ch) === 0) {
                try {
                  ch.deleteBin();
                } catch (eDB) {}
              }
            }
          }
        }
        cleanEmptyBins(app.project.rootItem);
      }

      app.project.save();

      // Reopen original project so the editor stays in their exact working project
      app.openDocument(origPath);

      return okResult({
        trimmed: true,
        removedCount: removedCount,
        reopenedOriginal: origPath
      });
    } catch (err) {
      return errResult("Temizlenmiş proje kopyası oluşturulurken hata: " + err.toString());
    }
  }

  return {
    ping: ping,
    browseFolder: browseFolder,
    saveProject: saveProject,
    scanProject: scanProject,
    createTrimmedProjectCopy: createTrimmedProjectCopy
  };
})();
