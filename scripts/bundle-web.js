"use strict";

const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const publicDir = path.join(root, "public");
const wwwDir = path.join(root, "www");

function rimraf(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(from, to);
    else fs.copyFileSync(from, to);
  }
}

function copyFile(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

function bundlePublicEngine() {
  const sharedDest = path.join(publicDir, "shared");
  const engineDest = path.join(publicDir, "engine");
  fs.mkdirSync(sharedDest, { recursive: true });
  fs.mkdirSync(engineDest, { recursive: true });
  for (const file of ["constants.js", "uuid.js", "lan.js"]) {
    copyFile(path.join(root, "shared", file), path.join(sharedDest, file));
  }
  for (const file of ["game.js", "bots.js", "room.js"]) {
    copyFile(path.join(root, "server", file), path.join(engineDest, file));
  }
}

function bundleWww() {
  rimraf(wwwDir);
  copyDir(publicDir, wwwDir);
}

bundlePublicEngine();
bundleWww();
console.log("Bundled offline web assets into public/ and www/");
