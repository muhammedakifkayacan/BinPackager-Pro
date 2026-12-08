"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");
const zlib = require("zlib");

const repoRoot = path.resolve(__dirname, "..");
const core = require(path.join(repoRoot, "js", "packager-core.js"));
const scratchBase = fs.mkdtempSync(path.join(os.tmpdir(), "binpackager-test-"));

function writeDummyFile(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
  return filePath;
}

async function runTests() {
  try {
    console.log("1. Validating ExtendScript host.jsx & ae-collect.jsx ES3 compatibility...");
    const hostJsxCode = fs.readFileSync(path.join(repoRoot, "jsx", "host.jsx"), "utf8");
    const aeCollectCode = fs.readFileSync(path.join(repoRoot, "jsx", "ae-collect.jsx"), "utf8");
    assert(!/\b(let|const)\s+/.test(hostJsxCode), "host.jsx must not use ES6 let/const");
    assert(hostJsxCode.indexOf("=>") === -1, "host.jsx must not use arrow functions");
    assert(!/\b(let|const)\s+/.test(aeCollectCode), "ae-collect.jsx must not use ES6 let/const");
    assert(aeCollectCode.indexOf("=>") === -1, "ae-collect.jsx must not use arrow functions");
    assert.strictEqual(typeof core.detectAfterEffectsApp, "function");
    assert.strictEqual(typeof core.collectAfterEffectsProjectsBatch, "function");

    const srcRoot = path.join(scratchBase, "sources");
    const card1Clip = writeDummyFile(path.join(srcRoot, "Card1/C0001.MP4"), Buffer.alloc(4096, 0x41));
    writeDummyFile(path.join(srcRoot, "Card1/C0001.xmp"), "<x:xmpmeta>camera1</x:xmpmeta>");
    const card1Proxy = writeDummyFile(path.join(srcRoot, "Proxies/C0001_Proxy.mp4"), Buffer.alloc(1024, 0x50));
    const card2Clip = writeDummyFile(path.join(srcRoot, "Card2/C0001.MP4"), Buffer.alloc(8192, 0x42));
    const audioMusic = writeDummyFile(path.join(srcRoot, "Audio/Müzik & Tema.wav"), Buffer.alloc(2048, 0x43));
    const unusedBroll = writeDummyFile(path.join(srcRoot, "Unused/extra_broll.mov"), Buffer.alloc(1500, 0x44));
    const seqFrame1 = writeDummyFile(path.join(srcRoot, "VFX/intro_0001.exr"), "EXR_FRAME_1");
    writeDummyFile(path.join(srcRoot, "VFX/intro_0002.exr"), "EXR_FRAME_2");
    writeDummyFile(path.join(srcRoot, "VFX/intro_0003.exr"), "EXR_FRAME_3");
    const mogrtAsset = writeDummyFile(
      path.join(srcRoot, "Motion Graphics Template Media/Apple Lower Third/bg_plate.png"),
      "MOGRT_PNG_DATA"
    );

    const srcPrprojPath = path.join(srcRoot, "Reklam Filmi.prproj");
    const escapeXml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const fontPayloadB64 = Buffer.from('{"fontEditValue":"ArialRoundedMTBold"}', "utf8").toString("base64");
    const prprojXml = `<?xml version="1.0" encoding="UTF-8" ?>
<PremiereData Version="3">
\t<Project ObjectID="1" ClassID="62ad66dd-0dcd-42da-a660-6d8fbde94876" Version="42">
\t\t<ScratchDiskSettings ObjectRef="9"/>
\t\t<Media ObjectURef="uid-card1"/>
\t\t<StartKeyframeValue Encoding="base64" BinaryHash="1234">${fontPayloadB64}</StartKeyframeValue>
\t\t<Node Version="1"><Properties Version="1">
\t\t\t<project.settings.lastknowngoodprojectpath>${escapeXml(srcPrprojPath)}</project.settings.lastknowngoodprojectpath>
\t\t\t<Project.Metadata.Schema>&lt;?xml version="1.0" encoding="UTF-8" ?&gt;&#10;&lt;xmp/&gt;</Project.Metadata.Schema>
\t\t</Properties></Node>
\t</Project>
\t<ScratchDiskSettings ObjectID="9" ClassID="4c6ed82b-a81c-4df1-8bd0-750504c4b560" Version="4">
\t\t<CapturedVideoLocation0>/Volumes/OldScratch</CapturedVideoLocation0>
\t\t<VideoPreviewLocation0>/Volumes/OldScratch</VideoPreviewLocation0>
\t</ScratchDiskSettings>
\t<VideoStream ObjectID="500" ClassID="abc" Version="1"><IsStill>false</IsStill></VideoStream>
\t<Media ObjectUID="uid-card1" ClassID="7a5c103e-f3ac-4391-b6b4-7cc3d2f9a7ff" Version="27">
\t\t<FilePath>${escapeXml(card1Clip)}</FilePath>
\t\t<ActualMediaFilePath>${escapeXml(card1Clip)}</ActualMediaFilePath>
\t</Media>
\t<Media ObjectUID="uid-card1-proxy" ClassID="7a5c103e-f3ac-4391-b6b4-7cc3d2f9a7ff" Version="27">
\t\t<FilePath>${escapeXml(card1Proxy)}</FilePath>
\t\t<ActualMediaFilePath>${escapeXml(card1Proxy)}</ActualMediaFilePath>
\t</Media>
\t<Media ObjectUID="uid-card2" ClassID="7a5c103e-f3ac-4391-b6b4-7cc3d2f9a7ff" Version="27">
\t\t<FilePath>${escapeXml(card2Clip)}</FilePath>
\t\t<ActualMediaFilePath>${escapeXml(card2Clip)}</ActualMediaFilePath>
\t</Media>
\t<Media ObjectUID="uid-audio" ClassID="7a5c103e-f3ac-4391-b6b4-7cc3d2f9a7ff" Version="27">
\t\t<FilePath>${escapeXml(audioMusic)}</FilePath>
\t\t<RelativePath>../Audio/${escapeXml(path.basename(audioMusic))}</RelativePath>
\t\t<ActualMediaFilePath>${escapeXml(audioMusic)}</ActualMediaFilePath>
\t</Media>
\t<Media ObjectUID="uid-seq" ClassID="7a5c103e-f3ac-4391-b6b4-7cc3d2f9a7ff" Version="27">
\t\t<VideoStream ObjectRef="500"/>
\t\t<FilePath>${escapeXml(seqFrame1)}</FilePath>
\t\t<ActualMediaFilePath>${escapeXml(seqFrame1)}</ActualMediaFilePath>
\t</Media>
\t<Media ObjectUID="uid-mogrt" ClassID="7a5c103e-f3ac-4391-b6b4-7cc3d2f9a7ff" Version="27">
\t\t<FilePath>${escapeXml(mogrtAsset)}</FilePath>
\t\t<ActualMediaFilePath>${escapeXml(mogrtAsset)}</ActualMediaFilePath>
\t</Media>
</PremiereData>`;
    fs.writeFileSync(srcPrprojPath, zlib.gzipSync(Buffer.from(prprojXml, "utf8")));

    function makeCollection(arr, countProp) {
      const obj = {};
      arr.forEach((v, idx) => { obj[idx] = v; });
      obj[countProp] = arr.length;
      return obj;
    }

    const cam1 = { nodeId: "n1", name: "C0001.MP4", type: 1, getMediaPath: () => card1Clip, hasProxy: () => true, getProxyPath: () => card1Proxy, isOffline: () => false };
    const cam2 = { nodeId: "n2", name: "C0001.MP4", type: 1, getMediaPath: () => card2Clip, hasProxy: () => false, isOffline: () => false };
    const dupCam1 = { nodeId: "n1_dup", name: "C0001_Select", type: 1, getMediaPath: () => card1Clip, isOffline: () => false };
    const audioItem = { nodeId: "n3", name: "Müzik & Tema.wav", type: 1, getMediaPath: () => audioMusic, isOffline: () => false };
    const vfxSeq = { nodeId: "n4", name: "intro_[0001-0003].exr", type: 1, getMediaPath: () => seqFrame1, isOffline: () => false };
    const unusedItem = { nodeId: "n5", name: "extra_broll.mov", type: 1, getMediaPath: () => unusedBroll, isOffline: () => false };
    const nestedSeqItem = { nodeId: "seq_item_nested", name: "Multicam", type: 1, isSequence: () => true };
    const mainSeqItem = { nodeId: "seq_item_main", name: "Main", type: 1, isSequence: () => true };

    const sandbox = {
      File: function (p) { this.fsName = p; },
      Folder: { selectDialog: () => null },
      app: {
        version: "27.0.0",
        project: {
          name: "Reklam Filmi.prproj",
          path: srcPrprojPath,
          activeSequence: { sequenceID: "seq_main", name: "Main" },
          sequences: makeCollection([
            {
              sequenceID: "seq_nested",
              name: "Multicam",
              projectItem: nestedSeqItem,
              videoTracks: makeCollection([{ clips: makeCollection([{ projectItem: cam1 }, { projectItem: cam2 }], "numItems") }], "numTracks"),
              audioTracks: makeCollection([], "numTracks")
            },
            {
              sequenceID: "seq_main",
              name: "Main",
              projectItem: mainSeqItem,
              videoTracks: makeCollection([{ clips: makeCollection([{ projectItem: nestedSeqItem }, { projectItem: vfxSeq }], "numItems") }], "numTracks"),
              audioTracks: makeCollection([{ clips: makeCollection([{ projectItem: audioItem }], "numItems") }], "numTracks")
            }
          ], "numSequences"),
          rootItem: {
            type: 3,
            children: makeCollection([
              {
                nodeId: "b1", name: "01_Çekimler", type: 2,
                children: makeCollection([
                  { nodeId: "b1a", name: "A_Kamera: Röportaj", type: 2, children: makeCollection([cam1, cam2], "numItems") },
                  { nodeId: "b1b", name: "B_Roll", type: 2, children: makeCollection([unusedItem], "numItems") }
                ], "numItems")
              },
              { nodeId: "b2", name: "02_Selects", type: 2, children: makeCollection([dupCam1], "numItems") },
              { nodeId: "b3", name: "03_Ses & Müzik", type: 2, children: makeCollection([audioItem], "numItems") },
              { nodeId: "b4", name: "04_VFX", type: 2, children: makeCollection([vfxSeq], "numItems") },
              { nodeId: "b5", name: "05_Boş_Klasör", type: 2, children: makeCollection([], "numItems") },
              { nodeId: "smart", name: "Search Bin", type: 2 },
              nestedSeqItem,
              mainSeqItem
            ], "numItems")
          }
        }
      }
    };

    vm.createContext(sandbox);
    vm.runInContext(hostJsxCode, sandbox);
    const scanRes = JSON.parse(vm.runInContext("BinPackagerHost.scanProject()", sandbox));
    assert.strictEqual(scanRes.ok, true);

    console.log("2. Validating Bin-mirroring packaging, collision handling & .prproj XML rewriting...");
    const allPlan = core.buildPackagePlan(scanRes.data, {
      destinationBaseDir: path.join(scratchBase, "out_all"),
      folderMode: "premiere_bins",
      scopeMode: "all"
    });
    assert.strictEqual(allPlan.stats.deduplicatedRefsCount, 1);

    const plan = core.buildPackagePlan(scanRes.data, {
      destinationBaseDir: path.join(scratchBase, "out_active"),
      packageName: "Reklam_Filmi_Paket",
      folderMode: "premiere_bins",
      scopeMode: "active_sequence",
      includeProxies: true,
      includeImageSequences: true,
      includeSidecars: true,
      includeMogrtMedia: true,
      createEmptyBins: true
    });
    assert.strictEqual(plan.stats.collisionRenamedCount, 1);
    assert(!plan.transfers.some((t) => t.sourcePath === unusedBroll));

    const summary = await core.executePackagePlan(plan);
    const pkgRoot = summary.packageRootDir;

    assert(fs.existsSync(path.join(pkgRoot, "01_Çekimler/A_Kamera- Röportaj/C0001.MP4")));
    assert(fs.existsSync(path.join(pkgRoot, "01_Çekimler/A_Kamera- Röportaj/C0001_02.MP4")));
    assert(fs.existsSync(path.join(pkgRoot, "01_Çekimler/A_Kamera- Röportaj/C0001.xmp")));
    assert(fs.existsSync(path.join(pkgRoot, "_Proxies/01_Çekimler/A_Kamera- Röportaj/C0001_Proxy.mp4")));
    assert(fs.existsSync(path.join(pkgRoot, "03_Ses & Müzik/Müzik & Tema.wav")));
    assert(fs.existsSync(path.join(pkgRoot, "04_VFX/VFX/intro_0003.exr")));
    assert(fs.existsSync(path.join(pkgRoot, "_Motion_Graphics_Media/Apple Lower Third/bg_plate.png")));
    assert(fs.existsSync(path.join(pkgRoot, "05_Boş_Klasör")));
    assert(fs.existsSync(path.join(pkgRoot, "_Fonts/Kullanilan_Fontlar.txt")));
    assert(summary.fontSummary.detectedCount >= 1);
    assert(fs.existsSync(summary.reportPath));

    const outXml = zlib.gunzipSync(fs.readFileSync(summary.packagedPrprojPath)).toString("utf8");
    assert(outXml.includes("&#10;"));
    assert(outXml.includes("01_Çekimler/A_Kamera- Röportaj/C0001.MP4"));
    assert(outXml.includes("01_Çekimler/A_Kamera- Röportaj/C0001_02.MP4"));
    assert(outXml.includes("<CapturedVideoLocation0>SameAsProject</CapturedVideoLocation0>"));

    console.log("ALL TESTS PASSED!");
  } finally {
    fs.rmSync(scratchBase, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
