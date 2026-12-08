/**
 * BinPackager Pro — Core Packaging & .prproj XML Rewriter Engine (Node.js & CEP Dual-Mode)
 * Works both via <script src="./js/packager-core.js"> in Adobe CEP and require() in Node.js.
 */
(function (rootScope) {
"use strict";

var _nodeReq = (typeof cep_node !== "undefined" && cep_node.require)
  ? cep_node.require
  : (typeof require === "function" ? require : null);

if (!_nodeReq) {
  throw new Error("Node.js runtime (require / cep_node.require) bulunamadı. CEP manifest --enable-nodejs kontrol edin.");
}

var fs = _nodeReq("fs");
var os = _nodeReq("os");
var path = _nodeReq("path");
var stream = _nodeReq("stream");
var zlib = _nodeReq("zlib");
var childProcess = _nodeReq("child_process");
var StringDecoder = _nodeReq("string_decoder").StringDecoder;

var VIDEO_EXTS = {
  ".mp4": true, ".mov": true, ".mxf": true, ".avi": true, ".mkv": true,
  ".mts": true, ".m2ts": true, ".r3d": true, ".braw": true, ".ari": true,
  ".webm": true, ".mpg": true, ".mpeg": true, ".m4v": true, ".3gp": true,
  ".crm": true, ".dng": true
};

var AUDIO_EXTS = {
  ".wav": true, ".mp3": true, ".aac": true, ".m4a": true, ".aif": true,
  ".aiff": true, ".flac": true, ".ogg": true, ".bwf": true, ".wma": true
};

var IMAGE_EXTS = {
  ".png": true, ".jpg": true, ".jpeg": true, ".tif": true, ".tiff": true,
  ".exr": true, ".dpx": true, ".tga": true, ".bmp": true, ".webp": true,
  ".gif": true, ".psd": true, ".ai": true, ".eps": true, ".svg": true,
  ".heic": true
};

var SEQ_FRAME_EXTS = {
  ".png": true, ".jpg": true, ".jpeg": true, ".tif": true, ".tiff": true,
  ".exr": true, ".dpx": true, ".tga": true, ".bmp": true, ".cin": true
};

var SIDECAR_EXTS_MAP = {
  ".xmp": true,
  ".sidecar": true,
  ".rmd": true,
  ".smi": true,
  ".ale": true,
  ".lut": true,
  ".cube": true
};

/**
 * Normalizes a filesystem path into a canonical lookup key (NFC-normalized for macOS Turkish chars).
 */
function normalizePathKey(p) {
  if (!p || typeof p !== "string") return "";
  var trimmed = p.trim();
  if (!trimmed) return "";
  var resolved = path.resolve(trimmed);
  if (typeof resolved.normalize === "function") {
    resolved = resolved.normalize("NFC");
  }
  if (process.platform === "win32") {
    resolved = resolved.toLowerCase();
  }
  return resolved;
}

/**
 * Sanitizes a Premiere Bin or Project name into a cross-platform safe folder/file segment
 * while preserving Turkish and international letters (ç, ğ, ı, İ, ö, ş, ü).
 */
function sanitizeSegment(raw, fallback) {
  var fb = fallback || "Unnamed";
  if (raw === null || raw === undefined) return fb;
  var s = String(raw).trim();
  if (typeof s.normalize === "function") {
    s = s.normalize("NFC");
  }
  // Replace filesystem-reserved characters across macOS, Windows & ExFAT
  s = s.replace(/[\/\\:*?"<>|\x00-\x1F]/g, "-");
  // Collapse repeated spaces
  s = s.replace(/\s+/g, " ").trim();
  // Strip trailing dots/spaces (Windows/ExFAT compatibility)
  s = s.replace(/[. ]+$/g, "");
  if (!s || s === "." || s === "..") return fb;
  return s;
}

function decodeXmlEntities(text) {
  if (!text) return "";
  return String(text)
    .replace(/&#x([0-9a-fA-F]+);/g, function (_, hex) {
      return String.fromCharCode(parseInt(hex, 16));
    })
    .replace(/&#([0-9]+);/g, function (_, dec) {
      return String.fromCharCode(parseInt(dec, 10));
    })
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function encodeXmlEntities(text) {
  if (!text) return "";
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function classifyMediaCategory(filePath) {
  var ext = path.extname(filePath || "").toLowerCase();
  if (VIDEO_EXTS[ext]) return "Video";
  if (AUDIO_EXTS[ext]) return "Audio";
  if (IMAGE_EXTS[ext]) return "Images";
  if (ext === ".aep" || ext === ".mogrt" || ext === ".aegraphic" || ext === ".prproj") {
    return "Graphics_AE";
  }
  return "Other_Media";
}

function isGzipBuffer(buf) {
  return Boolean(buf && buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b);
}

function readPrprojXmlString(prprojPath) {
  if (!prprojPath || !fs.existsSync(prprojPath)) {
    return null;
  }
  // Skip synchronous full-string preview inspection on giant .prproj files (>20MB gzipped ≈ >300MB XML)
  // to keep preview instant and avoid V8's 512MB string limit. Streaming rewritePrprojFile handles any size.
  try {
    if (fs.statSync(prprojPath).size > 20 * 1024 * 1024) {
      return null;
    }
  } catch (eSt) {}
  var raw = fs.readFileSync(prprojPath);
  if (isGzipBuffer(raw)) {
    return zlib.gunzipSync(raw).toString("utf8");
  }
  return raw.toString("utf8");
}

/**
 * Checks if a path stored inside <Media><FilePath>...</FilePath></Media> looks like
 * a real filesystem path rather than Premiere's synthetic numeric IDs (e.g. "1196574294").
 */
function looksLikeRealFilePath(str) {
  if (!str) return false;
  var s = String(str).trim();
  if (!s) return false;
  if (/^\d+$/.test(s)) return false;
  if (s.indexOf("/") !== -1 || /^[A-Za-z]:\\/.test(s) || s.indexOf("\\") !== -1) {
    return true;
  }
  return false;
}

/**
 * Extracts <Media> entries from a saved .prproj XML to discover:
 * 1. Hidden capsule media (Motion Graphics Template Media, graphic assets, LUTs)
 * 2. Which image files are marked as Still vs Image Sequence (<IsStill>false</IsStill>)
 */
function inspectPrprojMediaMetadata(prprojPath) {
  var result = {
    allMediaPaths: [],
    nonStillPaths: {},
    mogrtPaths: []
  };
  if (!prprojPath || !fs.existsSync(prprojPath)) {
    return result;
  }
  var xml = null;
  try {
    xml = readPrprojXmlString(prprojPath);
  } catch (e) {
    return result;
  }
  if (!xml) return result;

  // Map VideoStream ObjectID -> IsStill boolean
  var videoStreamStillMap = {};
  var vsRegex = /<VideoStream\b[^>]*ObjectID="(\d+)"[^>]*>([\s\S]*?)<\/VideoStream>/g;
  var vsMatch;
  while ((vsMatch = vsRegex.exec(xml)) !== null) {
    var oid = vsMatch[1];
    var body = vsMatch[2];
    var isStillMatch = /<IsStill>(true|false)<\/IsStill>/.exec(body);
    if (isStillMatch) {
      videoStreamStillMap[oid] = isStillMatch[1] === "true";
    }
  }

  var seen = {};
  var mediaRegex = /<Media\b[^>]*>([\s\S]*?)<\/Media>/g;
  var mMatch;
  while ((mMatch = mediaRegex.exec(xml)) !== null) {
    var mBody = mMatch[1];
    var fpMatch = /<FilePath>([\s\S]*?)<\/FilePath>/.exec(mBody);
    var afpMatch = /<ActualMediaFilePath>([\s\S]*?)<\/ActualMediaFilePath>/.exec(mBody);
    var rawPath = fpMatch ? decodeXmlEntities(fpMatch[1].trim()) : (afpMatch ? decodeXmlEntities(afpMatch[1].trim()) : "");
    if (!looksLikeRealFilePath(rawPath)) continue;

    var key = normalizePathKey(rawPath);
    if (!seen[key]) {
      seen[key] = true;
      result.allMediaPaths.push(rawPath);

      if (rawPath.indexOf("Motion Graphics Template Media") !== -1 || /\.aegraphic$/i.test(rawPath) || /\.mogrt$/i.test(rawPath)) {
        result.mogrtPaths.push(rawPath);
      }
    }

    var vsRefMatch = /<VideoStream\s+ObjectRef="(\d+)"\s*\/>/.exec(mBody);
    if (vsRefMatch && videoStreamStillMap[vsRefMatch[1]] === false) {
      result.nonStillPaths[key] = true;
    }
  }

  return result;
}

function safeStat(filePath) {
  try {
    var st = fs.statSync(filePath);
    if (st.isFile()) return st;
  } catch (e) {}
  return null;
}

/**
 * Detects numbered frames belonging to an Image Sequence (e.g., render_0001.exr .. render_0120.exr).
 */
function detectImageSequenceFrames(firstFramePath, itemDisplayName, isMarkedNonStill) {
  var ext = path.extname(firstFramePath);
  if (!SEQ_FRAME_EXTS[ext.toLowerCase()]) return null;

  var base = path.basename(firstFramePath, ext);
  var match = /^(.*?)(\d{1,8})$/.exec(base);
  if (!match) return null;

  // Avoid treating ordinary single photos (IMG_1234.JPG) as sequences unless Premiere marks
  // the clip as an Image Sequence (Video / non-still) OR the clip name indicates a frame range
  var nameLooksSequential = Boolean(
    itemDisplayName &&
    (/\[\d+\s*-\s*\d+\]/.test(itemDisplayName) || itemDisplayName.toLowerCase().indexOf("sequence") !== -1)
  );
  if (!isMarkedNonStill && !nameLooksSequential) {
    return null;
  }

  var prefix = match[1];
  var digitLen = match[2].length;
  var dir = path.dirname(firstFramePath);
  var entries = [];
  try {
    entries = fs.readdirSync(dir);
  } catch (e) {
    return null;
  }

  var frames = [];
  var lowerExt = ext.toLowerCase();
  for (var i = 0; i < entries.length; i++) {
    var fname = entries[i];
    if (path.extname(fname).toLowerCase() !== lowerExt) continue;
    var fbase = fname.slice(0, fname.length - ext.length);
    if (fbase.indexOf(prefix) !== 0) continue;
    var tail = fbase.slice(prefix.length);
    if (/^\d+$/.test(tail) && (tail.length === digitLen || tail.length >= 1)) {
      frames.push(path.join(dir, fname));
    }
  }

  frames.sort();
  if (frames.length <= 1) return null;
  return frames;
}

/**
 * Detects camera sidecars (.xmp, .braw.sidecar, .RMD) and spanned RED R3D chunks (_002.R3D...)
 * using a single directory read so case-insensitive filesystems (macOS APFS / Windows) never double-match.
 */
function detectSidecarAndSpannedFiles(mediaPath) {
  var extras = [];
  if (!mediaPath) return extras;
  var dir = path.dirname(mediaPath);
  var mediaFileName = path.basename(mediaPath);
  var mediaFileLower = mediaFileName.toLowerCase();
  var ext = path.extname(mediaFileName);
  var baseNoExt = mediaFileName.slice(0, mediaFileName.length - ext.length);
  var baseNoExtLower = baseNoExt.toLowerCase();

  var isSpannedR3dFirst = ext.toLowerCase() === ".r3d" && /_001$/i.test(baseNoExt);
  var r3dPrefixLower = isSpannedR3dFirst ? baseNoExtLower.slice(0, -4) : "";

  var siblings = [];
  try {
    siblings = fs.readdirSync(dir);
  } catch (eDir) {
    return extras;
  }

  for (var i = 0; i < siblings.length; i++) {
    var sib = siblings[i];
    var sibLower = sib.toLowerCase();
    if (sibLower === mediaFileLower) continue;

    // 1. Check clip.xmp or clip.mp4.xmp or clip.braw.sidecar
    var matchedSidecar = false;
    if (sibLower.indexOf(baseNoExtLower + ".") === 0) {
      var tailFromStem = sibLower.slice(baseNoExtLower.length); // e.g. ".xmp" or ".braw.sidecar" or ".mp4.xmp"
      var lastDotExt = path.extname(sibLower);
      if (
        SIDECAR_EXTS_MAP[tailFromStem] ||
        tailFromStem === ".braw.sidecar" ||
        (sibLower.indexOf(mediaFileLower + ".") === 0 && SIDECAR_EXTS_MAP[lastDotExt])
      ) {
        matchedSidecar = true;
      }
    }

    // 2. Check spanned RED R3D chunks (_002.R3D, _003.R3D...)
    var matchedR3dChunk = false;
    if (isSpannedR3dFirst && sibLower.indexOf(r3dPrefixLower + "_") === 0 && /\.r3d$/i.test(sibLower)) {
      matchedR3dChunk = true;
    }

    if (matchedSidecar || matchedR3dChunk) {
      var fullSib = path.join(dir, sib);
      if (safeStat(fullSib)) {
        extras.push(fullSib);
      }
    }
  }

  return extras;
}

/**
 * Resolves the relative target directory inside the package folder for a given ProjectItem.
 */
function computeItemTargetRelDir(item, options) {
  var folderMode = options.folderMode || "premiere_bins";
  var useMediaSubfolder = Boolean(options.useMediaSubfolder);
  var mediaSubfolderName = sanitizeSegment(options.mediaSubfolderName || "Media", "Media");
  var rootLooseFolderName = sanitizeSegment(options.rootMediaFolderName || "_Root_Media", "_Root_Media");

  var segments = [];
  if (useMediaSubfolder) {
    segments.push(mediaSubfolderName);
  }

  var binSegments = [];
  if (Array.isArray(item.binPath)) {
    for (var i = 0; i < item.binPath.length; i++) {
      binSegments.push(sanitizeSegment(item.binPath[i], "Bin"));
    }
  }

  var category = classifyMediaCategory(item.mediaPath || item.name || "");

  if (folderMode === "media_type") {
    var catFolderMap = {
      "Video": "01_Video",
      "Audio": "02_Audio",
      "Images": "03_Images",
      "Graphics_AE": "04_Graphics_AE",
      "Other_Media": "05_Other"
    };
    segments.push(catFolderMap[category] || "05_Other");
  } else if (folderMode === "bins_plus_type") {
    if (binSegments.length > 0) {
      for (var b = 0; b < binSegments.length; b++) segments.push(binSegments[b]);
    } else if (!useMediaSubfolder) {
      segments.push(rootLooseFolderName);
    }
    segments.push(category);
  } else {
    // Default: "premiere_bins" — Exact Premiere Bin Hierarchy!
    if (binSegments.length > 0) {
      for (var j = 0; j < binSegments.length; j++) segments.push(binSegments[j]);
    } else {
      // Item sits loose at the top level of Premiere's Project Panel
      if (!useMediaSubfolder) {
        segments.push(rootLooseFolderName);
      }
    }
  }

  return segments.join("/");
}

/**
 * Checks whether an item passes the user's selected Scope filter.
 */
function isItemInScope(item, options, activeSequenceId) {
  var scopeMode = options.scopeMode || "all";
  if (scopeMode === "all") return true;

  var usedSeqs = Array.isArray(item.usedInSequenceIds) ? item.usedInSequenceIds : [];
  if (usedSeqs.length === 0) return false;

  if (scopeMode === "used_all_sequences") {
    return true;
  }
  if (scopeMode === "active_sequence") {
    if (!activeSequenceId) return false;
    return usedSeqs.indexOf(activeSequenceId) !== -1;
  }
  if (scopeMode === "selected_sequences") {
    var selected = Array.isArray(options.selectedSequenceIds) ? options.selectedSequenceIds : [];
    for (var i = 0; i < selected.length; i++) {
      if (usedSeqs.indexOf(selected[i]) !== -1) return true;
    }
    return false;
  }
  return true;
}

/**
 * Allocates a collision-safe relative destination file path.
 * If another DIFFERENT physical source file already claimed "01_Cam/C0001.MP4",
 * disambiguates to "01_Cam/C0001_02.MP4", "01_Cam/C0001_03.MP4", etc.
 */
function allocateTargetRelPath(desiredRelDir, fileName, sourceKey, claimedRelPaths) {
  var safeFileName = sanitizeSegment(fileName, "media_file");
  var ext = path.extname(safeFileName);
  var stem = ext ? safeFileName.slice(0, -ext.length) : safeFileName;

  var candidateRel = desiredRelDir ? (desiredRelDir + "/" + safeFileName) : safeFileName;
  var lookupKey = candidateRel.toLowerCase();

  if (!claimedRelPaths[lookupKey] || claimedRelPaths[lookupKey] === sourceKey) {
    var wasCollision = false;
    claimedRelPaths[lookupKey] = sourceKey;
    return { relPath: candidateRel, renamed: wasCollision, finalFileName: safeFileName };
  }

  var counter = 2;
  while (counter < 10000) {
    var suffix = counter < 10 ? ("0" + counter) : String(counter);
    var nextName = stem + "_" + suffix + ext;
    var nextRel = desiredRelDir ? (desiredRelDir + "/" + nextName) : nextName;
    var nextKey = nextRel.toLowerCase();
    if (!claimedRelPaths[nextKey] || claimedRelPaths[nextKey] === sourceKey) {
      claimedRelPaths[nextKey] = sourceKey;
      return { relPath: nextRel, renamed: true, finalFileName: nextName };
    }
    counter++;
  }

  throw new Error("Dosya adı çakışması çözülemedi: " + fileName);
}

/**
 * Builds a complete, verifiable Packaging Plan (used for both Dry-Run Tree Preview and Execution).
 */
function buildPackagePlan(scanData, userOptions) {
  var options = Object.assign({
    destinationBaseDir: "",
    packageName: "",
    folderMode: "premiere_bins",        // "premiere_bins" | "bins_plus_type" | "media_type"
    useMediaSubfolder: false,           // false = Bins directly next to .prproj, true = inside Media/
    mediaSubfolderName: "Media",
    rootMediaFolderName: "_Root_Media",
    scopeMode: "all",                   // "all" | "used_all_sequences" | "active_sequence" | "selected_sequences"
    selectedSequenceIds: [],
    includeProxies: false,
    includeImageSequences: true,
    includeSidecars: true,
    includeMogrtMedia: true,
    collectAfterEffectsProjects: true,
    collectFonts: true,
    createEmptyBins: false,
    duplicateAcrossBins: false,         // false = copy physical file once even if duplicated in multiple bins
    normalizeScratchDisks: true,
    trimUnusedFromPackagedPrproj: false
  }, userOptions || {});

  var rawProjectBaseName = String(scanData.projectName || "Project").replace(/\.prproj$/i, "");
  var defaultPkgName = sanitizeSegment(rawProjectBaseName + "_Packaged", "Project_Packaged");
  var packageFolderName = sanitizeSegment(options.packageName || defaultPkgName, defaultPkgName);
  var prprojFileName = sanitizeSegment(rawProjectBaseName, "Project") + ".prproj";

  var packageRootDir = options.destinationBaseDir
    ? path.join(path.resolve(options.destinationBaseDir), packageFolderName)
    : path.join("/Preview", packageFolderName);

  var packagedPrprojPath = path.join(packageRootDir, prprojFileName);

  var prprojMeta = scanData.isSaved && scanData.projectPath
    ? inspectPrprojMediaMetadata(scanData.projectPath)
    : { allMediaPaths: [], nonStillPaths: {}, mogrtPaths: [] };

  // Filter items in scope
  var rawItems = Array.isArray(scanData.items) ? scanData.items : [];
  var scopedItems = [];
  var keptNodeIds = [];

  for (var i = 0; i < rawItems.length; i++) {
    var it = rawItems[i];
    if (it.isSequence || it.kind === "sequence") continue;
    if (!isItemInScope(it, options, scanData.activeSequenceId)) continue;
    scopedItems.push(it);
    if (it.nodeId) keptNodeIds.push(it.nodeId);
  }

  // Sort scoped items so items used in sequences & deeper/named bins get priority when deduplicating
  scopedItems.sort(function (a, b) {
    var aUsed = (a.usedInSequenceIds && a.usedInSequenceIds.length > 0) ? 1 : 0;
    var bUsed = (b.usedInSequenceIds && b.usedInSequenceIds.length > 0) ? 1 : 0;
    if (aUsed !== bUsed) return bUsed - aUsed;
    var aHasBin = (a.binPath && a.binPath.length > 0) ? 1 : 0;
    var bHasBin = (b.binPath && b.binPath.length > 0) ? 1 : 0;
    return bHasBin - aHasBin;
  });

  var claimedRelPaths = {}; // relPathLower -> sourceKey
  var primaryTransferBySourceKey = {}; // sourceKey -> transferRecord
  var transfers = []; // Array of file copy operations
  var offlineItems = [];
  var syntheticSkippedCount = 0;
  var deduplicatedRefsCount = 0;
  var collisionRenamedCount = 0;

  function addTransfer(srcPath, desiredRelDir, role, ownerItemName, allowDuplicateCopyForBin) {
    var sKey = normalizePathKey(srcPath);
    if (!sKey) return null;

    if (primaryTransferBySourceKey[sKey] && !allowDuplicateCopyForBin) {
      deduplicatedRefsCount++;
      return primaryTransferBySourceKey[sKey];
    }

    var st = safeStat(srcPath);
    if (!st) {
      return null;
    }

    var alloc = allocateTargetRelPath(
      desiredRelDir,
      path.basename(srcPath),
      allowDuplicateCopyForBin ? (sKey + "::" + desiredRelDir) : sKey,
      claimedRelPaths
    );
    if (alloc.renamed) {
      collisionRenamedCount++;
    }

    var destAbsPath = path.join(packageRootDir, alloc.relPath.split("/").join(path.sep));
    var rec = {
      sourcePath: srcPath,
      sourceKey: sKey,
      relPath: alloc.relPath,
      destPath: destAbsPath,
      sizeBytes: st.size,
      mtimeMs: st.mtimeMs,
      role: role, // "media" | "proxy" | "sequence_frame" | "sidecar" | "mogrt"
      itemName: ownerItemName || path.basename(srcPath),
      renamedOnCollision: alloc.renamed,
      isSecondaryBinDuplicate: Boolean(primaryTransferBySourceKey[sKey])
    };

    transfers.push(rec);
    if (!primaryTransferBySourceKey[sKey]) {
      primaryTransferBySourceKey[sKey] = rec;
    }
    return rec;
  }

  for (var idx = 0; idx < scopedItems.length; idx++) {
    var item = scopedItems[idx];
    if (!item.mediaPath || !looksLikeRealFilePath(item.mediaPath)) {
      // Synthetic items (Adjustment Layer, Color Matte, Bars & Tone, Universal Counting Leader, Titles)
      syntheticSkippedCount++;
      continue;
    }

    var srcStat = safeStat(item.mediaPath);
    if (!srcStat) {
      // Only treat as missing/offline when the file truly does not exist on disk.
      // Premiere's item.isOffline() can return true for unrendered .aep/.aegraphic items
      // even when the actual file exists on disk and should still be packaged.
      offlineItems.push({
        name: item.name,
        binPath: item.binPath || [],
        mediaPath: item.mediaPath
      });
      continue;
    }

    var itemRelDir = computeItemTargetRelDir(item, options);
    var srcKey = normalizePathKey(item.mediaPath);
    var alreadyCopied = Boolean(primaryTransferBySourceKey[srcKey]);

    if (alreadyCopied && !options.duplicateAcrossBins) {
      deduplicatedRefsCount++;
    } else {
      // Check if this item is an Image Sequence (PNG/EXR/DPX/TGA/JPG sequence)
      var seqFrames = null;
      if (options.includeImageSequences) {
        seqFrames = detectImageSequenceFrames(
          item.mediaPath,
          item.name,
          Boolean(item.isImageSequence || prprojMeta.nonStillPaths[srcKey])
        );
      }

      if (seqFrames && seqFrames.length > 1) {
        // Place image sequence into its own clean subfolder inside the Bin, preserving its source folder name
        var parentFolderName = path.basename(path.dirname(item.mediaPath));
        var fallbackSeqName = String(item.name || path.basename(item.mediaPath, path.extname(item.mediaPath))).replace(/\.[^.]+$/, "");
        var seqFolderName = sanitizeSegment(parentFolderName || fallbackSeqName, "ImageSequence");
        var seqRelDir = itemRelDir ? (itemRelDir + "/" + seqFolderName) : seqFolderName;
        for (var f = 0; f < seqFrames.length; f++) {
          addTransfer(
            seqFrames[f],
            seqRelDir,
            f === 0 ? "media" : "sequence_frame",
            item.name,
            options.duplicateAcrossBins && alreadyCopied
          );
        }
      } else {
        var mainRec = addTransfer(
          item.mediaPath,
          itemRelDir,
          "media",
          item.name,
          options.duplicateAcrossBins && alreadyCopied
        );

        // Sidecars & Spanned R3D chunks go right next to the media file in the same Bin folder
        if (mainRec && options.includeSidecars) {
          var sidecars = detectSidecarAndSpannedFiles(item.mediaPath);
          for (var sc = 0; sc < sidecars.length; sc++) {
            addTransfer(sidecars[sc], itemRelDir, "sidecar", item.name, false);
          }
        }
      }
    }

    // Proxies
    if (options.includeProxies && item.hasProxy && item.proxyPath && looksLikeRealFilePath(item.proxyPath)) {
      if (safeStat(item.proxyPath)) {
        var binSub = (Array.isArray(item.binPath) && item.binPath.length > 0)
          ? item.binPath.map(function (seg) { return sanitizeSegment(seg, "Bin"); }).join("/")
          : sanitizeSegment(options.rootMediaFolderName || "_Root_Media", "_Root_Media");
        var proxyRelDir = "_Proxies/" + binSub;
        addTransfer(item.proxyPath, proxyRelDir, "proxy", item.name + " (Proxy)", false);
      }
    }
  }

  // Hidden MOGRT / Capsule Media referenced inside .prproj XML
  if (options.includeMogrtMedia && prprojMeta.mogrtPaths.length > 0) {
    for (var m = 0; m < prprojMeta.mogrtPaths.length; m++) {
      var mogrtSrc = prprojMeta.mogrtPaths[m];
      var mKey = normalizePathKey(mogrtSrc);
      if (primaryTransferBySourceKey[mKey]) continue;
      if (!safeStat(mogrtSrc)) continue;

      // Preserve subfolder inside "Motion Graphics Template Media" if present so capsule structure stays intact
      var marker = "Motion Graphics Template Media";
      var mIdx = mogrtSrc.indexOf(marker);
      var subRel = "_Motion_Graphics_Media";
      if (mIdx !== -1) {
        var after = mogrtSrc.slice(mIdx + marker.length).replace(/^[\/\\]+/, "");
        var subDir = path.dirname(after);
        if (subDir && subDir !== ".") {
          var cleanParts = subDir.split(/[\/\\]+/).map(function (p) { return sanitizeSegment(p, "Capsule"); });
          subRel = "_Motion_Graphics_Media/" + cleanParts.join("/");
        }
      }
      addTransfer(mogrtSrc, subRel, "mogrt", path.basename(mogrtSrc), false);
    }
  }

  // Empty Bins (if user wants Premiere's full folder template created even for empty bins)
  var emptyBinRelDirs = [];
  if (options.createEmptyBins && options.folderMode !== "media_type" && Array.isArray(scanData.bins)) {
    var existingDirs = {};
    for (var t = 0; t < transfers.length; t++) {
      var dirPart = path.posix.dirname(transfers[t].relPath);
      if (dirPart && dirPart !== ".") {
        var acc = "";
        var segs = dirPart.split("/");
        for (var sg = 0; sg < segs.length; sg++) {
          acc = acc ? (acc + "/" + segs[sg]) : segs[sg];
          existingDirs[acc.toLowerCase()] = true;
        }
      }
    }

    for (var bIdx = 0; bIdx < scanData.bins.length; bIdx++) {
      var binObj = scanData.bins[bIdx];
      if (!Array.isArray(binObj.binPath) || binObj.binPath.length === 0) continue;
      var parts = [];
      if (options.useMediaSubfolder) {
        parts.push(sanitizeSegment(options.mediaSubfolderName || "Media", "Media"));
      }
      for (var bp = 0; bp < binObj.binPath.length; bp++) {
        parts.push(sanitizeSegment(binObj.binPath[bp], "Bin"));
      }
      var relBinDir = parts.join("/");
      if (!existingDirs[relBinDir.toLowerCase()]) {
        existingDirs[relBinDir.toLowerCase()] = true;
        emptyBinRelDirs.push(relBinDir);
      }
    }
  }

  // Calculate summary stats & build hierarchical folder tree for UI preview
  var totalBytes = 0;
  var aepFilesCount = 0;
  var countsByRole = {
    media: 0,
    proxy: 0,
    sequence_frame: 0,
    sidecar: 0,
    mogrt: 0
  };

  for (var tr = 0; tr < transfers.length; tr++) {
    totalBytes += transfers[tr].sizeBytes;
    var r = transfers[tr].role;
    countsByRole[r] = (countsByRole[r] || 0) + 1;
    if (path.extname(transfers[tr].sourcePath || "").toLowerCase() === ".aep") {
      aepFilesCount++;
    }
  }

  var tree = buildPreviewTree(packageFolderName, prprojFileName, transfers, emptyBinRelDirs);

  // Check destination disk free space if Node >= 18.15 (fs.statfsSync)
  var freeDiskBytes = null;
  if (options.destinationBaseDir && typeof fs.statfsSync === "function") {
    try {
      var checkDir = options.destinationBaseDir;
      while (checkDir && !fs.existsSync(checkDir)) {
        var parent = path.dirname(checkDir);
        if (parent === checkDir) break;
        checkDir = parent;
      }
      if (checkDir && fs.existsSync(checkDir)) {
        var sfs = fs.statfsSync(checkDir);
        freeDiskBytes = Number(sfs.bavail) * Number(sfs.bsize);
      }
    } catch (eStatFs) {}
  }

  return {
    options: options,
    packageFolderName: packageFolderName,
    packageRootDir: packageRootDir,
    prprojFileName: prprojFileName,
    packagedPrprojPath: packagedPrprojPath,
    sourcePrprojPath: scanData.projectPath || "",
    isProjectSaved: Boolean(scanData.isSaved),
    transfers: transfers,
    primaryTransferBySourceKey: primaryTransferBySourceKey,
    emptyBinRelDirs: emptyBinRelDirs,
    offlineItems: offlineItems,
    keptNodeIds: keptNodeIds,
    stats: {
      totalFiles: transfers.length,
      totalBytes: totalBytes,
      freeDiskBytes: freeDiskBytes,
      countsByRole: countsByRole,
      offlineCount: offlineItems.length,
      deduplicatedRefsCount: deduplicatedRefsCount,
      collisionRenamedCount: collisionRenamedCount,
      syntheticSkippedCount: syntheticSkippedCount,
      emptyBinsCreatedCount: emptyBinRelDirs.length,
      aepFilesCount: aepFilesCount
    },
    tree: tree
  };
}

/**
 * Builds a clean nested tree model for rendering the interactive Folder Preview in UI & HTML report.
 */
function buildPreviewTree(packageFolderName, prprojFileName, transfers, emptyBinRelDirs) {
  var root = {
    name: packageFolderName,
    kind: "folder",
    sizeBytes: 0,
    fileCount: 0,
    childrenMap: {},
    children: []
  };

  // Add packaged .prproj at root
  root.childrenMap["__file__" + prprojFileName] = {
    name: prprojFileName,
    kind: "prproj",
    sizeBytes: 0,
    role: "project"
  };

  function ensureFolderChain(relDir) {
    if (!relDir || relDir === ".") return root;
    var parts = relDir.split("/");
    var curr = root;
    for (var i = 0; i < parts.length; i++) {
      var seg = parts[i];
      if (!seg) continue;
      var key = "__dir__" + seg.toLowerCase();
      if (!curr.childrenMap[key]) {
        curr.childrenMap[key] = {
          name: seg,
          kind: "folder",
          sizeBytes: 0,
          fileCount: 0,
          childrenMap: {},
          children: []
        };
      }
      curr = curr.childrenMap[key];
    }
    return curr;
  }

  for (var e = 0; e < emptyBinRelDirs.length; e++) {
    ensureFolderChain(emptyBinRelDirs[e]);
  }

  for (var i = 0; i < transfers.length; i++) {
    var t = transfers[i];
    var dirName = path.posix.dirname(t.relPath);
    var baseName = path.posix.basename(t.relPath);
    var folderNode = ensureFolderChain(dirName === "." ? "" : dirName);
    folderNode.childrenMap["__file__" + baseName.toLowerCase()] = {
      name: baseName,
      kind: "file",
      role: t.role,
      sizeBytes: t.sizeBytes,
      renamedOnCollision: t.renamedOnCollision
    };

    // Bubble up sizes & counts
    var walkParts = (dirName === "." ? "" : dirName).split("/");
    root.sizeBytes += t.sizeBytes;
    root.fileCount += 1;
    var cursor = root;
    for (var w = 0; w < walkParts.length; w++) {
      if (!walkParts[w]) continue;
      var dKey = "__dir__" + walkParts[w].toLowerCase();
      if (cursor.childrenMap[dKey]) {
        cursor = cursor.childrenMap[dKey];
        cursor.sizeBytes += t.sizeBytes;
        cursor.fileCount += 1;
      }
    }
  }

  function finalizeNode(node) {
    if (!node.childrenMap) return node;
    var keys = Object.keys(node.childrenMap);
    var list = [];
    for (var k = 0; k < keys.length; k++) {
      list.push(finalizeNode(node.childrenMap[keys[k]]));
    }
    list.sort(function (a, b) {
      var rank = function (n) {
        if (n.kind === "prproj") return 0;
        if (n.kind === "folder") return 1;
        return 2;
      };
      var ra = rank(a);
      var rb = rank(b);
      if (ra !== rb) return ra - rb;
      return a.name.localeCompare(b.name, "tr", { numeric: true, sensitivity: "base" });
    });
    delete node.childrenMap;
    node.children = list;
    return node;
  }

  return finalizeNode(root);
}

function isGzipFile(filePath) {
  var head = Buffer.alloc(2);
  var fd = fs.openSync(filePath, "r");
  try {
    return fs.readSync(fd, head, 0, 2, 0) === 2 && head[0] === 0x1f && head[1] === 0x8b;
  } finally {
    fs.closeSync(fd);
  }
}

function patchMediaBlock(fullBlock, prprojDir, primaryTransferBySourceKey) {
  var m = /^<Media\b([^>]*)>([\s\S]*?)<\/Media>$/.exec(fullBlock);
  if (!m) return { block: fullBlock, rewritten: false };
  var attrs = m[1];
  var body = m[2];

  var fpMatch = /<FilePath>([\s\S]*?)<\/FilePath>/.exec(body);
  var afpMatch = /<ActualMediaFilePath>([\s\S]*?)<\/ActualMediaFilePath>/.exec(body);

  var matchedRec = null;
  if (fpMatch) {
    var decodedFp = decodeXmlEntities(fpMatch[1].trim());
    if (looksLikeRealFilePath(decodedFp)) {
      matchedRec = primaryTransferBySourceKey[normalizePathKey(decodedFp)] || null;
    }
  }
  if (!matchedRec && afpMatch) {
    var decodedAfp = decodeXmlEntities(afpMatch[1].trim());
    if (looksLikeRealFilePath(decodedAfp)) {
      matchedRec = primaryTransferBySourceKey[normalizePathKey(decodedAfp)] || null;
    }
  }

  if (!matchedRec) {
    return { block: fullBlock, rewritten: false };
  }

  var newAbsPath = matchedRec.destPath;
  var relFromPrproj = path.relative(prprojDir, newAbsPath).split(path.sep).join("/");
  if (relFromPrproj.indexOf("./") !== 0 && relFromPrproj.indexOf("../") !== 0) {
    relFromPrproj = "./" + relFromPrproj;
  }
  if (process.platform === "win32") {
    relFromPrproj = relFromPrproj.replace(/\//g, "\\");
  }

  var escapedAbs = encodeXmlEntities(newAbsPath);
  var escapedRel = encodeXmlEntities(relFromPrproj);

  var newBody = body;
  if (/<FilePath>[\s\S]*?<\/FilePath>/.test(newBody)) {
    newBody = newBody.replace(/<FilePath>[\s\S]*?<\/FilePath>/, "<FilePath>" + escapedAbs + "</FilePath>");
  }
  if (/<ActualMediaFilePath>[\s\S]*?<\/ActualMediaFilePath>/.test(newBody)) {
    newBody = newBody.replace(
      /<ActualMediaFilePath>[\s\S]*?<\/ActualMediaFilePath>/,
      "<ActualMediaFilePath>" + escapedAbs + "</ActualMediaFilePath>"
    );
  }
  if (/<RelativePath>[\s\S]*?<\/RelativePath>/.test(newBody)) {
    newBody = newBody.replace(
      /<RelativePath>[\s\S]*?<\/RelativePath>/,
      "<RelativePath>" + escapedRel + "</RelativePath>"
    );
  } else if (/<FilePath>[\s\S]*?<\/FilePath>/.test(newBody)) {
    newBody = newBody.replace(
      /(<FilePath>[\s\S]*?<\/FilePath>)/,
      "$1\n\t\t<RelativePath>" + escapedRel + "</RelativePath>"
    );
  }

  return { block: "<Media" + attrs + ">" + newBody + "</Media>", rewritten: true };
}

function patchScratchDiskBlock(fullBlock, options) {
  if (options && options.normalizeScratchDisks === false) return fullBlock;
  var m = /^<ScratchDiskSettings\b([^>]*)>([\s\S]*?)<\/ScratchDiskSettings>$/.exec(fullBlock);
  if (!m) return fullBlock;
  var patched = m[2].replace(/<([A-Za-z]+Location0)>[\s\S]*?<\/\1>/g, "<$1>SameAsProject</$1>");
  return "<ScratchDiskSettings" + m[1] + ">" + patched + "</ScratchDiskSettings>";
}

function verifyPrprojHeaderStream(prprojPath) {
  return new Promise(function (resolve, reject) {
    var settled = false;
    var headerSample = "";
    var fileStream = fs.createReadStream(prprojPath, { highWaterMark: 32 * 1024 });
    var gunzip = zlib.createGunzip();
    var decoder = new StringDecoder("utf8");

    function done(err) {
      if (settled) return;
      settled = true;
      try { fileStream.destroy(); } catch (e1) {}
      try { gunzip.destroy(); } catch (e2) {}
      if (err) reject(err);
      else resolve(true);
    }

    gunzip.on("data", function (chunk) {
      headerSample += decoder.write(chunk);
      if (headerSample.indexOf("<PremiereData") !== -1) {
        return done(null);
      }
      if (headerSample.length > 65536) {
        return done(new Error("Yazılan .prproj doğrulama kontrolünden geçemedi (<PremiereData bulunamadı)."));
      }
    });

    fileStream.on("error", done);
    gunzip.on("error", done);
    gunzip.on("end", function () {
      if (headerSample.indexOf("<PremiereData") !== -1) done(null);
      else done(new Error("Yazılan .prproj doğrulama kontrolünden geçemedi."));
    });

    fileStream.pipe(gunzip);
  });
}

var _cachedSystemFontIndex = null;

function parseSfntNameTable(buf, tableOffset) {
  var out = { postScript: [], fullName: [] };
  if (tableOffset + 12 > buf.length) return out;
  var numTables = buf.readUInt16BE(tableOffset + 4);
  var nameOff = 0;
  for (var i = 0; i < numTables; i++) {
    var rec = tableOffset + 12 + i * 16;
    if (rec + 16 > buf.length) break;
    if (buf.toString("ascii", rec, rec + 4) === "name") {
      nameOff = buf.readUInt32BE(rec + 8);
      break;
    }
  }
  if (!nameOff || nameOff + 6 > buf.length) return out;
  var count = buf.readUInt16BE(nameOff + 2);
  var strOff = nameOff + buf.readUInt16BE(nameOff + 4);
  for (var j = 0; j < count; j++) {
    var r = nameOff + 6 + j * 12;
    if (r + 12 > buf.length) break;
    var platformId = buf.readUInt16BE(r);
    var nameId = buf.readUInt16BE(r + 6);
    var length = buf.readUInt16BE(r + 8);
    var offset = buf.readUInt16BE(r + 10);
    if (nameId !== 4 && nameId !== 6) continue;
    var start = strOff + offset;
    if (start + length > buf.length) continue;
    var val = "";
    if (platformId === 3 || platformId === 0) {
      var chars = [];
      for (var k = 0; k + 1 < length; k += 2) {
        chars.push(String.fromCharCode(buf.readUInt16BE(start + k)));
      }
      val = chars.join("").trim();
    } else if (platformId === 1) {
      val = buf.toString("latin1", start, start + length).trim();
    }
    if (!val) continue;
    if (nameId === 6) out.postScript.push(val);
    else if (nameId === 4) out.fullName.push(val);
  }
  return out;
}

function readFontFileNames(filePath) {
  var buf = fs.readFileSync(filePath);
  if (buf.length < 16) return { postScript: [], fullName: [] };
  var tag = buf.toString("ascii", 0, 4);
  if (tag === "ttcf") {
    var numFonts = Math.min(buf.readUInt32BE(8), 24);
    var all = { postScript: [], fullName: [] };
    for (var i = 0; i < numFonts; i++) {
      if (12 + i * 4 + 4 > buf.length) break;
      var off = buf.readUInt32BE(12 + i * 4);
      var sub = parseSfntNameTable(buf, off);
      for (var p = 0; p < sub.postScript.length; p++) all.postScript.push(sub.postScript[p]);
      for (var f = 0; f < sub.fullName.length; f++) all.fullName.push(sub.fullName[f]);
    }
    return all;
  }
  return parseSfntNameTable(buf, 0);
}

/**
 * Indexes locally installed TTF/OTF/TTC fonts on macOS & Windows by PostScript & Full name.
 */
function buildSystemFontIndex(forceRefresh) {
  if (_cachedSystemFontIndex && !forceRefresh) return _cachedSystemFontIndex;

  var dirs = [];
  if (process.platform === "darwin") {
    dirs = [
      path.join(os.homedir(), "Library", "Fonts"),
      "/Library/Fonts",
      "/System/Library/Fonts/Supplemental",
      "/System/Library/Fonts"
    ];
  } else if (process.platform === "win32") {
    if (process.env.LOCALAPPDATA) {
      dirs.push(path.join(process.env.LOCALAPPDATA, "Microsoft", "Windows", "Fonts"));
    }
    dirs.push(path.join(process.env.WINDIR || "C:\\Windows", "Fonts"));
  }

  var postScriptMap = {};
  var lowerMap = {};
  var IGNORE_GENERIC = { "symbol": true, "system": true, "regular": true, "bold": true, "italic": true };

  function walkFonts(dirPath, depth) {
    if (depth > 3 || !fs.existsSync(dirPath)) return;
    var entries = [];
    try { entries = fs.readdirSync(dirPath); } catch (e) { return; }
    for (var i = 0; i < entries.length; i++) {
      var full = path.join(dirPath, entries[i]);
      var st = null;
      try { st = fs.statSync(full); } catch (eSt) { continue; }
      if (st.isDirectory()) {
        walkFonts(full, depth + 1);
      } else if (/\.(ttf|otf|ttc)$/i.test(entries[i])) {
        try {
          var names = readFontFileNames(full);
          for (var p = 0; p < names.postScript.length; p++) {
            var ps = names.postScript[p];
            if (!ps || ps.length < 4 || IGNORE_GENERIC[ps.toLowerCase()]) continue;
            if (!postScriptMap[ps]) postScriptMap[ps] = full;
            if (!lowerMap[ps.toLowerCase()]) lowerMap[ps.toLowerCase()] = { postScript: ps, filePath: full };
          }
          for (var fn = 0; fn < names.fullName.length; fn++) {
            var fullN = names.fullName[fn];
            if (!fullN || fullN.length < 4 || IGNORE_GENERIC[fullN.toLowerCase()]) continue;
            if (!lowerMap[fullN.toLowerCase()]) lowerMap[fullN.toLowerCase()] = { postScript: fullN, filePath: full };
          }
        } catch (eFont) {}
      }
    }
  }

  for (var d = 0; d < dirs.length; d++) {
    walkFonts(dirs[d], 0);
  }

  _cachedSystemFontIndex = { postScriptMap: postScriptMap, lowerMap: lowerMap };
  return _cachedSystemFontIndex;
}

function extractFontsFromBase64Block(fullBlock, fontIndex, foundFontsMap) {
  if (!fontIndex || !fullBlock || fullBlock.length > 131072) return;
  if (fullBlock.indexOf('Encoding="base64"') === -1) return;
  var m = />([A-Za-z0-9+\/=\s]+)<\/StartKeyframeValue>$/.exec(fullBlock);
  if (!m) return;
  var decoded = "";
  try {
    decoded = Buffer.from(m[1].replace(/\s+/g, ""), "base64").toString("utf8");
  } catch (eB64) {
    return;
  }

  // 1. Explicit JSON font fields used by Premiere Essential Graphics / MOGRT text params
  var jsonRe = /"(?:fontEditValue|fontName|mFontEditValue)"\s*:\s*"([^"\\]{2,80})"/g;
  var jm;
  while ((jm = jsonRe.exec(decoded)) !== null) {
    if (jm[1]) foundFontsMap[jm[1]] = true;
  }

  // 2. Exact PostScript font names embedded in Premiere binary text parameter blobs
  var tokenRe = /[A-Za-z][A-Za-z0-9_-]{3,63}/g;
  var tm;
  while ((tm = tokenRe.exec(decoded)) !== null) {
    var tok = tm[0];
    if (fontIndex.postScriptMap[tok]) {
      foundFontsMap[tok] = true;
    }
  }
}

function collectUsedFontsToPackage(fontNames, packageRootDir, fontIndex) {
  var uniqueNames = [];
  var seenName = {};
  for (var i = 0; i < fontNames.length; i++) {
    var n = String(fontNames[i] || "").trim();
    if (!n || seenName[n]) continue;
    seenName[n] = true;
    uniqueNames.push(n);
  }

  var summary = {
    detectedCount: uniqueNames.length,
    copiedCount: 0,
    copiedBytes: 0,
    copiedFonts: [],
    unmatchedFonts: [],
    fontsDir: ""
  };

  if (uniqueNames.length === 0) return summary;

  var fontsDir = path.join(packageRootDir, "_Fonts");
  fs.mkdirSync(fontsDir, { recursive: true });
  summary.fontsDir = fontsDir;

  var copiedFilesMap = {};
  for (var u = 0; u < uniqueNames.length; u++) {
    var fname = uniqueNames[u];
    var matchedPath = fontIndex.postScriptMap[fname] || (fontIndex.lowerMap[fname.toLowerCase()] ? fontIndex.lowerMap[fname.toLowerCase()].filePath : "");
    if (!matchedPath || !safeStat(matchedPath)) {
      summary.unmatchedFonts.push(fname);
      continue;
    }

    var fileKey = normalizePathKey(matchedPath);
    if (!copiedFilesMap[fileKey]) {
      var destFontPath = path.join(fontsDir, sanitizeSegment(path.basename(matchedPath), "font.ttf"));
      try {
        var st = fs.statSync(matchedPath);
        if (!fs.existsSync(destFontPath) || fs.statSync(destFontPath).size !== st.size) {
          fs.copyFileSync(matchedPath, destFontPath);
        }
        copiedFilesMap[fileKey] = path.basename(destFontPath);
        summary.copiedCount++;
        summary.copiedBytes += st.size;
      } catch (eCp) {
        summary.unmatchedFonts.push(fname);
        continue;
      }
    }
    summary.copiedFonts.push({ fontName: fname, fileName: copiedFilesMap[fileKey] });
  }

  // Write human-readable font manifest inside _Fonts/
  var lines = [
    "BinPackager Pro — Projede Kullanilan Fontlar",
    "============================================",
    ""
  ];
  if (summary.copiedFonts.length > 0) {
    lines.push("Pakete Kopyalanan Font Dosyalari (" + summary.copiedCount + " dosya):");
    for (var cf = 0; cf < summary.copiedFonts.length; cf++) {
      lines.push("  - " + summary.copiedFonts[cf].fontName + " -> " + summary.copiedFonts[cf].fileName);
    }
    lines.push("");
  }
  if (summary.unmatchedFonts.length > 0) {
    lines.push("Adobe Fonts (Creative Cloud) veya Sistemde Dosyasi Bulunamayan Fontlar:");
    for (var uf = 0; uf < summary.unmatchedFonts.length; uf++) {
      lines.push("  - " + summary.unmatchedFonts[uf]);
    }
    lines.push("");
  }
  fs.writeFileSync(path.join(fontsDir, "Kullanilan_Fontlar.txt"), lines.join("\n"), "utf8");

  return summary;
}

/**
 * Streaming surgical .prproj XML rewriter — handles arbitrarily huge projects (500 MB – 5+ GB XML)
 * via Node.js Transform pipeline with native backpressure and self-closing tag safety.
 */
function rewritePrprojFile(sourcePrprojPath, destPrprojPath, primaryTransferBySourceKey, options, onBytesRead, fontIndex) {
  return new Promise(function (resolve, reject) {
    if (!sourcePrprojPath || !fs.existsSync(sourcePrprojPath)) {
      return reject(new Error("Kaynak .prproj dosyası okunamadı: " + sourcePrprojPath));
    }

    fs.mkdirSync(path.dirname(destPrprojPath), { recursive: true });

    var prprojDir = path.dirname(destPrprojPath);
    var escapedDestPrproj = encodeXmlEntities(destPrprojPath);
    var rewrittenMediaBlocks = 0;
    var detectedFontsMap = {};
    var collectFontsEnabled = Boolean(options && options.collectFonts && fontIndex);

    var gzippedInput = isGzipFile(sourcePrprojPath);
    var totalCompressedBytes = 0;
    try { totalCompressedBytes = fs.statSync(sourcePrprojPath).size; } catch (eSz) {}
    var readBytes = 0;

    var rawRead = fs.createReadStream(sourcePrprojPath, { highWaterMark: 256 * 1024 });
    rawRead.on("data", function (c) {
      readBytes += c.length;
      if (onBytesRead) onBytesRead(readBytes, totalCompressedBytes);
    });

    var gunzip = gzippedInput ? zlib.createGunzip() : null;
    var gzipOut = zlib.createGzip({ level: 4 });
    var writeStream = fs.createWriteStream(destPrprojPath);

    var decoder = new StringDecoder("utf8");
    var pending = "";
    var activeTag = null;
    var TAIL_KEEP = 64;
    var OPEN_TAG_RE = collectFontsEnabled
      ? /<(Media(?=[\s>\/])|ScratchDiskSettings(?=[\s>\/])|StartKeyframeValue(?=[\s>\/])|project\.settings\.lastknowngoodprojectpath>)/
      : /<(Media(?=[\s>\/])|ScratchDiskSettings(?=[\s>\/])|project\.settings\.lastknowngoodprojectpath>)/;

    function processPending(transformStream, isFinal) {
      while (pending.length > 0) {
        if (activeTag === null) {
          var match = OPEN_TAG_RE.exec(pending);
          if (!match) {
            if (isFinal) {
              transformStream.push(pending, "utf8");
              pending = "";
            } else if (pending.length > TAIL_KEEP) {
              var safeLen = pending.length - TAIL_KEEP;
              transformStream.push(pending.slice(0, safeLen), "utf8");
              pending = pending.slice(safeLen);
            }
            break;
          }

          var startIdx = match.index;
          if (startIdx > 0) {
            transformStream.push(pending.slice(0, startIdx), "utf8");
            pending = pending.slice(startIdx);
          }

          // Wait until we have the full opening tag's closing '>' to detect self-closing tags (<Media ObjectURef="..."/>)
          var openEndIdx = pending.indexOf(">");
          if (openEndIdx === -1) {
            if (isFinal) {
              transformStream.push(pending, "utf8");
              pending = "";
            }
            break;
          }

          // Self-closing tag! Emit immediately and do NOT wait for a closing </Tag>
          if (pending.charAt(openEndIdx - 1) === "/") {
            transformStream.push(pending.slice(0, openEndIdx + 1), "utf8");
            pending = pending.slice(openEndIdx + 1);
            continue;
          }

          var rawTag = match[1];
          activeTag = rawTag.charAt(rawTag.length - 1) === ">" ? rawTag.slice(0, -1) : rawTag;
        }

        // Inside non-self-closing activeTag — wait for closing tag
        var closeToken = "</" + activeTag + ">";
        var closeIdx = pending.indexOf(closeToken);
        if (closeIdx === -1) {
          if (isFinal) {
            transformStream.push(pending, "utf8");
            pending = "";
            activeTag = null;
          }
          break;
        }

        var endPos = closeIdx + closeToken.length;
        var fullBlock = pending.slice(0, endPos);
        pending = pending.slice(endPos);

        var outBlock = fullBlock;
        if (activeTag === "Media") {
          var res = patchMediaBlock(fullBlock, prprojDir, primaryTransferBySourceKey);
          outBlock = res.block;
          if (res.rewritten) rewrittenMediaBlocks++;
        } else if (activeTag === "ScratchDiskSettings") {
          outBlock = patchScratchDiskBlock(fullBlock, options);
        } else if (activeTag === "StartKeyframeValue") {
          extractFontsFromBase64Block(fullBlock, fontIndex, detectedFontsMap);
        } else if (activeTag === "project.settings.lastknowngoodprojectpath") {
          outBlock = "<project.settings.lastknowngoodprojectpath>" + escapedDestPrproj + "</project.settings.lastknowngoodprojectpath>";
        }

        activeTag = null;
        transformStream.push(outBlock, "utf8");
      }
    }

    var xmlTransform = new stream.Transform({
      transform: function (chunk, _enc, callback) {
        try {
          pending += decoder.write(chunk);
          processPending(this, false);
          callback();
        } catch (err) {
          callback(err);
        }
      },
      flush: function (callback) {
        try {
          pending += decoder.end();
          processPending(this, true);
          callback();
        } catch (err) {
          callback(err);
        }
      }
    });

    var settled = false;
    function fail(err) {
      if (settled) return;
      settled = true;
      try { rawRead.destroy(); } catch (e1) {}
      try { if (gunzip) gunzip.destroy(); } catch (e2) {}
      try { xmlTransform.destroy(); } catch (e3) {}
      try { gzipOut.destroy(); } catch (e4) {}
      try { writeStream.destroy(); } catch (e5) {}
      reject(err);
    }

    rawRead.on("error", fail);
    if (gunzip) gunzip.on("error", fail);
    xmlTransform.on("error", fail);
    gzipOut.on("error", fail);
    writeStream.on("error", fail);

    writeStream.on("finish", function () {
      if (settled) return;
      verifyPrprojHeaderStream(destPrprojPath)
        .then(function () {
          if (settled) return;
          settled = true;
          var finalSize = 0;
          try { finalSize = fs.statSync(destPrprojPath).size; } catch (eSt) {}
          resolve({
            rewrittenMediaBlocks: rewrittenMediaBlocks,
            prprojBytes: finalSize,
            detectedFonts: Object.keys(detectedFontsMap)
          });
        })
        .catch(fail);
    });

    if (gunzip) {
      rawRead.pipe(gunzip).pipe(xmlTransform).pipe(gzipOut).pipe(writeStream);
    } else {
      rawRead.pipe(xmlTransform).pipe(gzipOut).pipe(writeStream);
    }
  });
}

/**
 * Copies a single file asynchronously using APFS Copy-on-Write fast clone when possible,
 * falling back to streamed copying with live byte progress and preserving mtime.
 */
function copyFileVerifiedAsync(srcPath, destPath, expectedBytes, onChunkBytes, abortSignal) {
  return new Promise(function (resolve, reject) {
    if (abortSignal && abortSignal.aborted) {
      return reject(new Error("Paketleme kullanıcı tarafından iptal edildi."));
    }

    try {
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
    } catch (eDir) {
      return reject(eDir);
    }

    // Fast path: try copyFile with COPYFILE_FICLONE on macOS APFS (instantaneous on same volume)
    // Only use instant clone for files <= 64MB or try non-destructive copyFile first if on same device
    var canTryClone = fs.constants && typeof fs.constants.COPYFILE_FICLONE === "number";
    if (canTryClone) {
      try {
        var srcDev = fs.statSync(srcPath).dev;
        var dstDev = fs.statSync(path.dirname(destPath)).dev;
        if (srcDev === dstDev) {
          fs.copyFile(srcPath, destPath, fs.constants.COPYFILE_FICLONE, function (cloneErr) {
            if (!cloneErr) {
              try {
                var srcSt = fs.statSync(srcPath);
                var dstSt = fs.statSync(destPath);
                if (dstSt.size === srcSt.size) {
                  try { fs.utimesSync(destPath, srcSt.atime, srcSt.mtime); } catch (eUt) {}
                  if (onChunkBytes) onChunkBytes(dstSt.size);
                  return resolve(dstSt.size);
                }
              } catch (eVer) {}
            }
            streamCopy();
          });
          return;
        }
      } catch (eDev) {}
    }

    streamCopy();

    function streamCopy() {
      var readStream = fs.createReadStream(srcPath, { highWaterMark: 1024 * 1024 });
      var writeStream = fs.createWriteStream(destPath);
      var settled = false;

      function fail(err) {
        if (settled) return;
        settled = true;
        try { readStream.destroy(); } catch (e1) {}
        try { writeStream.destroy(); } catch (e2) {}
        try { if (fs.existsSync(destPath)) fs.unlinkSync(destPath); } catch (e3) {}
        reject(err);
      }

      readStream.on("data", function (chunk) {
        if (abortSignal && abortSignal.aborted) {
          return fail(new Error("Paketleme kullanıcı tarafından iptal edildi."));
        }
        if (onChunkBytes) onChunkBytes(chunk.length);
      });

      readStream.on("error", fail);
      writeStream.on("error", fail);

      writeStream.on("finish", function () {
        if (settled) return;
        settled = true;
        try {
          var srcSt = fs.statSync(srcPath);
          var dstSt = fs.statSync(destPath);
          if (expectedBytes !== undefined && dstSt.size !== srcSt.size) {
            return reject(new Error("Boyut doğrulama hatası: " + path.basename(destPath)));
          }
          try { fs.utimesSync(destPath, srcSt.atime, srcSt.mtime); } catch (eUt) {}
          resolve(dstSt.size);
        } catch (verErr) {
          reject(verErr);
        }
      });

      readStream.pipe(writeStream);
    }
  });
}

function formatBytesHuman(bytes) {
  if (!bytes || bytes <= 0) return "0 B";
  var units = ["B", "KB", "MB", "GB", "TB"];
  var idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  var val = bytes / Math.pow(1024, idx);
  return (idx === 0 ? String(val) : val.toFixed(idx >= 3 ? 2 : 1)) + " " + units[idx];
}

function generateHtmlReport(plan, rewriteStats, durationMs, aeSummary, fontSummary) {
  function esc(s) {
    return encodeXmlEntities(String(s || ""));
  }

  function renderTreeHtml(node, depth) {
    var icon = node.kind === "prproj" ? "🎬" : (node.kind === "folder" ? "📁" : "📄");
    var meta = node.kind === "folder"
      ? (" <span class='muted'>(" + node.fileCount + " dosya, " + formatBytesHuman(node.sizeBytes) + ")</span>")
      : (node.kind === "file" ? (" <span class='muted'>" + formatBytesHuman(node.sizeBytes) + "</span>") : " <span class='badge'>Premiere Project</span>");
    var html = "<div class='row' style='padding-left:" + (depth * 18) + "px'>" + icon + " <strong>" + esc(node.name) + "</strong>" + meta + "</div>";
    if (node.children && node.children.length > 0) {
      for (var i = 0; i < node.children.length; i++) {
        html += renderTreeHtml(node.children[i], depth + 1);
      }
    }
    return html;
  }

  var offlineHtml = "";
  if (plan.offlineItems.length > 0) {
    offlineHtml = "<h2>⚠️ Eksik / Offline Medyalar (" + plan.offlineItems.length + ")</h2><ul>";
    for (var o = 0; o < plan.offlineItems.length; o++) {
      offlineHtml += "<li><strong>" + esc(plan.offlineItems[o].name) + "</strong> — <code>" + esc(plan.offlineItems[o].mediaPath) + "</code></li>";
    }
    offlineHtml += "</ul>";
  }

  var aeHtml = "";
  if (aeSummary && aeSummary.requestedCount > 0) {
    aeHtml = "<h2>🎞️ After Effects (.aep) Bağlı Medya Paketleme</h2><ul>";
    if (aeSummary.warning) {
      aeHtml += "<li>⚠️ " + esc(aeSummary.warning) + "</li>";
    }
    if (Array.isArray(aeSummary.results)) {
      for (var ai = 0; ai < aeSummary.results.length; ai++) {
        var ar = aeSummary.results[ai];
        aeHtml += "<li><strong>" + esc(path.basename(ar.destAep || ar.srcAep)) + "</strong> — " +
          (ar.ok
            ? ("✅ " + ar.copiedAssets + " bağlı dosya (" + formatBytesHuman(ar.copiedBytes) + ") <code>" + esc(path.basename(ar.footageDir)) + "/</code> içine toplandı")
            : ("⚠️ Hata: " + esc(ar.error))) +
          (ar.missingAssets && ar.missingAssets.length > 0 ? (" · " + ar.missingAssets.length + " eksik AE medyası") : "") +
          "</li>";
      }
    }
    aeHtml += "</ul>";
  }

  var fontHtml = "";
  if (fontSummary && fontSummary.detectedCount > 0) {
    fontHtml = "<h2>🔤 Projede Kullanılan Fontlar (<code>_Fonts/</code>)</h2><ul>";
    for (var cf = 0; cf < fontSummary.copiedFonts.length; cf++) {
      fontHtml += "<li>✅ <strong>" + esc(fontSummary.copiedFonts[cf].fontName) + "</strong> → <code>_Fonts/" + esc(fontSummary.copiedFonts[cf].fileName) + "</code></li>";
    }
    for (var uf = 0; uf < fontSummary.unmatchedFonts.length; uf++) {
      fontHtml += "<li>☁️ <strong>" + esc(fontSummary.unmatchedFonts[uf]) + "</strong> — <span class='muted'>Adobe Fonts / Creative Cloud üzerinden senkronize edin</span></li>";
    }
    fontHtml += "</ul>";
  }

  return [
    "<!DOCTYPE html><html lang='tr'><head><meta charset='UTF-8'>",
    "<title>Paket Raporu — " + esc(plan.packageFolderName) + "</title>",
    "<style>",
    "body{font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text',sans-serif;background:#0d0f12;color:#e8ecf2;max-width:960px;margin:36px auto;padding:0 24px;line-height:1.55}",
    "h1{font-size:22px;margin-bottom:6px} h2{font-size:16px;margin-top:28px;color:#9bb4ff}",
    ".cards{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:18px 0}",
    ".card{background:#171a21;border:1px solid #262b36;border-radius:10px;padding:14px}",
    ".card .k{font-size:12px;color:#8c95a6} .card .v{font-size:20px;font-weight:600;margin-top:4px}",
    ".tree{background:#14171d;border:1px solid #242934;border-radius:10px;padding:16px;font-size:13px}",
    ".row{padding:3px 0} .muted{color:#818a9b;font-size:12px} .badge{background:#1e3a5f;color:#8ac4ff;padding:2px 7px;border-radius:99px;font-size:11px}",
    "code{color:#f2a65a;font-size:12px}",
    "</style></head><body>",
    "<h1>📦 BinPackager Pro — Proje Paketleme Raporu</h1>",
    "<div class='muted'>Oluşturulma: " + esc(new Date().toLocaleString("tr-TR")) + " • Süre: " + ((durationMs / 1000).toFixed(1)) + " sn</div>",
    "<div class='cards'>",
    "<div class='card'><div class='k'>Paketlenen Dosya</div><div class='v'>" + plan.stats.totalFiles + "</div></div>",
    "<div class='card'><div class='k'>Toplam Boyut</div><div class='v'>" + formatBytesHuman(plan.stats.totalBytes) + "</div></div>",
    "<div class='card'><div class='k'>Güncellenen .prproj Medya Bağı</div><div class='v'>" + rewriteStats.rewrittenMediaBlocks + "</div></div>",
    "<div class='card'><div class='k'>Offline / Atlanan</div><div class='v'>" + plan.stats.offlineCount + "</div></div>",
    "</div>",
    aeHtml,
    fontHtml,
    offlineHtml,
    "<h2>📂 Paket Klasör Yapısı (Premiere Bin Hiyerarşisi)</h2>",
    "<div class='tree'>" + renderTreeHtml(plan.tree, 0) + "</div>",
    "</body></html>"
  ].join("\n");
}

/**
 * Detects an installed Adobe After Effects application on macOS or Windows.
 * Prefers a currently running AE instance on macOS, otherwise picks the latest installed version.
 */
function detectAfterEffectsApp() {
  if (process.platform === "darwin") {
    try {
      var psOut = childProcess.execFileSync("ps", ["-Ao", "comm"], { encoding: "utf8", timeout: 4000 });
      var runningMatch = /\/(Adobe After Effects [0-9]{4}(?: \(Beta\))?)\.app\//i.exec(psOut);
      if (runningMatch && runningMatch[1]) {
        return { platform: "darwin", appName: runningMatch[1] };
      }
    } catch (ePs) {}

    try {
      var apps = fs.readdirSync("/Applications").filter(function (name) {
        return /^Adobe After Effects \d{4}/i.test(name);
      });
      apps.sort().reverse();
      for (var i = 0; i < apps.length; i++) {
        var appBundle = path.join("/Applications", apps[i], apps[i] + ".app");
        if (fs.existsSync(appBundle)) {
          return { platform: "darwin", appName: apps[i] };
        }
      }
    } catch (eApps) {}
    return null;
  }

  if (process.platform === "win32") {
    var adobeRoot = path.join(process.env.ProgramFiles || "C:\\Program Files", "Adobe");
    try {
      var dirs = fs.readdirSync(adobeRoot).filter(function (name) {
        return /^Adobe After Effects \d{4}/i.test(name);
      });
      dirs.sort().reverse();
      for (var w = 0; w < dirs.length; w++) {
        var exe = path.join(adobeRoot, dirs[w], "Support Files", "AfterFX.exe");
        if (fs.existsSync(exe)) {
          return { platform: "win32", exePath: exe, appName: dirs[w] };
        }
      }
    } catch (eWin) {}
    return null;
  }

  return null;
}

/**
 * Runs jsx/ae-collect.jsx inside Adobe After Effects to collect all linked footage
 * for every packaged .aep project and relink them inside the packaged .aep copy.
 */
function collectAfterEffectsProjectsBatch(aepJobs, extensionRootDir) {
  return new Promise(function (resolve) {
    if (!aepJobs || aepJobs.length === 0) {
      return resolve({ requestedCount: 0, collectedCount: 0, copiedAssets: 0, copiedBytes: 0, results: [], warning: "" });
    }

    var aeInfo = detectAfterEffectsApp();
    if (!aeInfo) {
      return resolve({
        requestedCount: aepJobs.length,
        collectedCount: 0,
        copiedAssets: 0,
        copiedBytes: 0,
        results: [],
        warning: "Bilgisayarda Adobe After Effects bulunamadığı için .aep dosyaları ham kopyalandı (iç bağlı medyalar toplanamadı)."
      });
    }

    var aeScriptCandidates = [];
    if (extensionRootDir) {
      aeScriptCandidates.push(path.join(extensionRootDir, "jsx", "ae-collect.jsx"));
    }
    if (typeof __dirname === "string") {
      aeScriptCandidates.push(path.resolve(__dirname, "..", "jsx", "ae-collect.jsx"));
    }
    var aeScriptSource = null;
    for (var s = 0; s < aeScriptCandidates.length; s++) {
      if (fs.existsSync(aeScriptCandidates[s])) {
        aeScriptSource = fs.readFileSync(aeScriptCandidates[s], "utf8");
        break;
      }
    }
    if (!aeScriptSource) {
      return resolve({
        requestedCount: aepJobs.length,
        collectedCount: 0,
        copiedAssets: 0,
        copiedBytes: 0,
        results: [],
        warning: "jsx/ae-collect.jsx betiği bulunamadığı için .aep dosyaları ham kopyalandı."
      });
    }

    var stamp = Date.now() + "_" + Math.floor(Math.random() * 10000);
    var manifestPath = path.join(os.tmpdir(), "bp_ae_manifest_" + stamp + ".json");
    var resultPath = path.join(os.tmpdir(), "bp_ae_result_" + stamp + ".json");
    var runnerJsxPath = path.join(os.tmpdir(), "bp_ae_run_" + stamp + ".jsx");

    fs.writeFileSync(manifestPath, JSON.stringify({ resultPath: resultPath, jobs: aepJobs }, null, 2), "utf8");

    var escapedManifest = manifestPath.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    var runnerCode = 'var __BP_AE_MANIFEST_PATH = "' + escapedManifest + '";\n' + aeScriptSource;
    fs.writeFileSync(runnerJsxPath, runnerCode, "utf8");

    function cleanupTemp() {
      try { if (fs.existsSync(manifestPath)) fs.unlinkSync(manifestPath); } catch (e1) {}
      try { if (fs.existsSync(resultPath)) fs.unlinkSync(resultPath); } catch (e2) {}
      try { if (fs.existsSync(runnerJsxPath)) fs.unlinkSync(runnerJsxPath); } catch (e3) {}
    }

    function parseAndFinish(execErr) {
      var summary = {
        requestedCount: aepJobs.length,
        aeApp: aeInfo.appName,
        collectedCount: 0,
        copiedAssets: 0,
        copiedBytes: 0,
        results: [],
        warning: ""
      };
      try {
        if (fs.existsSync(resultPath)) {
          var parsed = JSON.parse(fs.readFileSync(resultPath, "utf8"));
          if (!parsed.ok) {
            summary.warning = parsed.error || "After Effects .aep paketleme tamamlanamadı.";
          }
          if (Array.isArray(parsed.results)) {
            summary.results = parsed.results;
            for (var r = 0; r < parsed.results.length; r++) {
              if (parsed.results[r].ok) {
                summary.collectedCount++;
                summary.copiedAssets += parsed.results[r].copiedAssets || 0;
                summary.copiedBytes += parsed.results[r].copiedBytes || 0;
              }
            }
          }
        } else {
          summary.warning = execErr
            ? ("After Effects çalıştırılamadı (" + execErr.message + "); .aep dosyaları ham kopyalandı.")
            : "After Effects sonuç dosyası üretmedi; .aep dosyaları ham kopyalandı.";
        }
      } catch (eParse) {
        summary.warning = "After Effects sonucu okunamadı: " + eParse.message;
      } finally {
        cleanupTemp();
      }
      resolve(summary);
    }

    if (aeInfo.platform === "darwin") {
      var appleScript =
        'tell application "' + aeInfo.appName.replace(/"/g, '\\"') + '"\n' +
        '  DoScriptFile (POSIX file "' + runnerJsxPath.replace(/"/g, '\\"') + '")\n' +
        "end tell";
      childProcess.execFile("osascript", ["-e", appleScript], { timeout: 600000 }, function (err) {
        parseAndFinish(err);
      });
    } else if (aeInfo.platform === "win32") {
      childProcess.execFile(aeInfo.exePath, ["-r", runnerJsxPath], { timeout: 600000 }, function (err) {
        // AfterFX.exe -r may return immediately if AE is already open; poll briefly for resultPath
        var deadline = Date.now() + 180000;
        function pollWin() {
          if (fs.existsSync(resultPath) || Date.now() > deadline) {
            return parseAndFinish(err);
          }
          setTimeout(pollWin, 600);
        }
        pollWin();
      });
    } else {
      cleanupTemp();
      resolve({
        requestedCount: aepJobs.length,
        collectedCount: 0,
        copiedAssets: 0,
        copiedBytes: 0,
        results: [],
        warning: "Desteklenmeyen işletim sistemi; .aep dosyaları ham kopyalandı."
      });
    }
  });
}

/**
 * Executes a built Package Plan:
 * 1. Creates directories (including empty bins if enabled)
 * 2. Copies all media/proxies/frames/sidecars/MOGRTs with byte-size verification & progress callback
 * 3. Rewrites packaged .prproj XML paths (<FilePath>, <ActualMediaFilePath>, <RelativePath>, ScratchDisks)
 * 4. Writes package-manifest.json & Paket_Raporu.html
 */
async function executePackagePlan(plan, hooks) {
  var cb = hooks || {};
  var onProgress = cb.onProgress || function () {};
  var abortSignal = cb.abortSignal || null;
  var sourcePrprojOverride = cb.sourcePrprojOverride || plan.sourcePrprojPath;

  if (!sourcePrprojOverride || !fs.existsSync(sourcePrprojOverride)) {
    throw new Error("Kaynak .prproj dosyası bulunamadı. Lütfen projeyi önce Premiere'de kaydedin.");
  }

  if (fs.existsSync(plan.packageRootDir)) {
    var existingEntries = fs.readdirSync(plan.packageRootDir);
    if (existingEntries.length > 0 && !plan.options.allowNonEmptyDestination) {
      throw new Error("Hedef paket klasörü zaten var ve dolu: " + plan.packageRootDir + ". Lütfen paket adını değiştirin veya boş bir hedef seçin.");
    }
  }

  var startedAt = Date.now();
  fs.mkdirSync(plan.packageRootDir, { recursive: true });

  // Create empty bin directories if requested
  for (var e = 0; e < plan.emptyBinRelDirs.length; e++) {
    var emptyDirAbs = path.join(plan.packageRootDir, plan.emptyBinRelDirs[e].split("/").join(path.sep));
    fs.mkdirSync(emptyDirAbs, { recursive: true });
  }

  var totalBytes = plan.stats.totalBytes;
  var totalFiles = plan.transfers.length;
  var copiedBytes = 0;

  for (var i = 0; i < totalFiles; i++) {
    if (abortSignal && abortSignal.aborted) {
      throw new Error("Paketleme kullanıcı tarafından iptal edildi.");
    }

    var item = plan.transfers[i];
    onProgress({
      phase: "copying",
      fileIndex: i + 1,
      totalFiles: totalFiles,
      currentFile: item.relPath,
      copiedBytes: copiedBytes,
      totalBytes: totalBytes,
      percent: totalBytes > 0 ? Math.min(96, Math.round((copiedBytes / totalBytes) * 95)) : Math.round(((i) / Math.max(1, totalFiles)) * 95)
    });

    // Resume optimization: skip files already copied with exact matching byte size
    if (plan.options.skipExistingSameSize) {
      var existingDst = safeStat(item.destPath);
      if (existingDst && existingDst.size === item.sizeBytes) {
        copiedBytes += item.sizeBytes;
        continue;
      }
    }

    await copyFileVerifiedAsync(
      item.sourcePath,
      item.destPath,
      item.sizeBytes,
      function (deltaBytes) {
        copiedBytes += deltaBytes;
        onProgress({
          phase: "copying",
          fileIndex: i + 1,
          totalFiles: totalFiles,
          currentFile: item.relPath,
          copiedBytes: copiedBytes,
          totalBytes: totalBytes,
          percent: totalBytes > 0 ? Math.min(96, Math.round((copiedBytes / totalBytes) * 95)) : 95
        });
      },
      abortSignal
    );
  }

  onProgress({
    phase: "rewriting_prproj",
    fileIndex: totalFiles,
    totalFiles: totalFiles,
    currentFile: plan.prprojFileName,
    copiedBytes: copiedBytes,
    totalBytes: totalBytes,
    percent: 97
  });

  var fontIndex = plan.options.collectFonts ? buildSystemFontIndex(false) : null;

  var rewriteStats = await rewritePrprojFile(
    sourcePrprojOverride,
    plan.packagedPrprojPath,
    plan.primaryTransferBySourceKey,
    plan.options,
    function (readBytes, totalCompBytes) {
      var subPct = totalCompBytes > 0 ? Math.min(98, 97 + Math.floor((readBytes / totalCompBytes) * 1.5)) : 98;
      onProgress({
        phase: "rewriting_prproj",
        fileIndex: totalFiles,
        totalFiles: totalFiles,
        currentFile: plan.prprojFileName + " (" + formatBytesHuman(readBytes) + " / " + formatBytesHuman(totalCompBytes) + ")",
        copiedBytes: copiedBytes,
        totalBytes: totalBytes,
        percent: subPct
      });
    },
    fontIndex
  );

  // Collect After Effects (.aep) internal linked footage if enabled and .aep projects exist
  var aeSummary = { requestedCount: 0, collectedCount: 0, copiedAssets: 0, copiedBytes: 0, results: [], warning: "" };
  if (plan.options.collectAfterEffectsProjects !== false) {
    var seenAep = {};
    var aepJobs = [];
    for (var ai = 0; ai < plan.transfers.length; ai++) {
      var trItem = plan.transfers[ai];
      if (path.extname(trItem.sourcePath || "").toLowerCase() === ".aep") {
        if (!seenAep[trItem.sourceKey]) {
          seenAep[trItem.sourceKey] = true;
          var aepStem = path.basename(trItem.destPath, path.extname(trItem.destPath));
          aepJobs.push({
            srcAep: trItem.sourcePath,
            destAep: trItem.destPath,
            footageDir: path.join(path.dirname(trItem.destPath), aepStem + " (Footage)")
          });
        }
      }
    }

    if (aepJobs.length > 0) {
      onProgress({
        phase: "collecting_aep",
        fileIndex: totalFiles,
        totalFiles: totalFiles,
        currentFile: aepJobs.length + " After Effects (.aep) projesi toplanıyor…",
        copiedBytes: copiedBytes,
        totalBytes: totalBytes,
        percent: 98
      });
      aeSummary = await collectAfterEffectsProjectsBatch(aepJobs, cb.extensionRootDir || "");
    }
  }

  // Collect used fonts from both Premiere (.prproj) and After Effects (.aep) into _Fonts/
  var fontSummary = { detectedCount: 0, copiedCount: 0, copiedBytes: 0, copiedFonts: [], unmatchedFonts: [], fontsDir: "" };
  if (plan.options.collectFonts && fontIndex) {
    var allUsedFontNames = Array.isArray(rewriteStats.detectedFonts) ? rewriteStats.detectedFonts.slice() : [];
    if (Array.isArray(aeSummary.results)) {
      for (var arIdx = 0; arIdx < aeSummary.results.length; arIdx++) {
        var aeFonts = aeSummary.results[arIdx].usedFonts;
        if (Array.isArray(aeFonts)) {
          for (var af = 0; af < aeFonts.length; af++) allUsedFontNames.push(aeFonts[af]);
        }
      }
    }
    if (allUsedFontNames.length > 0) {
      onProgress({
        phase: "collecting_fonts",
        fileIndex: totalFiles,
        totalFiles: totalFiles,
        currentFile: allUsedFontNames.length + " font toplanıyor…",
        copiedBytes: copiedBytes,
        totalBytes: totalBytes,
        percent: 99
      });
      fontSummary = collectUsedFontsToPackage(allUsedFontNames, plan.packageRootDir, fontIndex);
    }
  }

  var durationMs = Date.now() - startedAt;

  // Write manifest & HTML summary report
  var manifestPath = path.join(plan.packageRootDir, "package-manifest.json");
  var reportPath = path.join(plan.packageRootDir, "Paket_Raporu.html");

  var manifestData = {
    generator: "BinPackager Pro v1.2.0",
    createdAt: new Date().toISOString(),
    durationMs: durationMs,
    sourceProject: plan.sourcePrprojPath,
    packagedProject: plan.packagedPrprojPath,
    folderMode: plan.options.folderMode,
    scopeMode: plan.options.scopeMode,
    stats: plan.stats,
    rewrittenMediaBlocks: rewriteStats.rewrittenMediaBlocks,
    afterEffectsCollection: aeSummary,
    fontsCollection: fontSummary,
    offlineItems: plan.offlineItems,
    files: plan.transfers.map(function (t) {
      return {
        relPath: t.relPath,
        role: t.role,
        sizeBytes: t.sizeBytes,
        originalPath: t.sourcePath,
        renamedOnCollision: t.renamedOnCollision
      };
    })
  };

  fs.writeFileSync(manifestPath, JSON.stringify(manifestData, null, 2), "utf8");
  fs.writeFileSync(reportPath, generateHtmlReport(plan, rewriteStats, durationMs, aeSummary, fontSummary), "utf8");

  onProgress({
    phase: "completed",
    fileIndex: totalFiles,
    totalFiles: totalFiles,
    currentFile: plan.prprojFileName,
    copiedBytes: totalBytes,
    totalBytes: totalBytes,
    percent: 100
  });

  return {
    packageRootDir: plan.packageRootDir,
    packagedPrprojPath: plan.packagedPrprojPath,
    reportPath: reportPath,
    manifestPath: manifestPath,
    copiedFiles: totalFiles,
    copiedBytes: copiedBytes,
    rewrittenMediaBlocks: rewriteStats.rewrittenMediaBlocks,
    aeSummary: aeSummary,
    fontSummary: fontSummary,
    durationMs: durationMs
  };
}

var api = {
  normalizePathKey: normalizePathKey,
  sanitizeSegment: sanitizeSegment,
  formatBytesHuman: formatBytesHuman,
  inspectPrprojMediaMetadata: inspectPrprojMediaMetadata,
  buildSystemFontIndex: buildSystemFontIndex,
  collectUsedFontsToPackage: collectUsedFontsToPackage,
  detectAfterEffectsApp: detectAfterEffectsApp,
  collectAfterEffectsProjectsBatch: collectAfterEffectsProjectsBatch,
  buildPackagePlan: buildPackagePlan,
  rewritePrprojFile: rewritePrprojFile,
  executePackagePlan: executePackagePlan
};

if (typeof module !== "undefined" && module.exports) {
  module.exports = api;
}
if (rootScope) {
  rootScope.BinPackagerCore = api;
}
})(typeof window !== "undefined" ? window : (typeof global !== "undefined" ? global : this));
