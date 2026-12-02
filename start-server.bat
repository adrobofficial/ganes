@echo off
title Giant Forest Web Swinger - Local Server
echo Starting local web server at http://localhost:8080/ ...
echo Press Ctrl+C to stop the server.
start "" "http://localhost:8080/"
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$listener = New-Object System.Net.HttpListener;" ^
  "$listener.Prefixes.Add('http://localhost:8080/');" ^
  "$listener.Start();" ^
  "$root = (Get-Location).Path;" ^
  "$mime = @{ '.html'='text/html; charset=utf-8'; '.css'='text/css; charset=utf-8'; '.js'='application/javascript; charset=utf-8'; '.glb'='model/gltf-binary'; '.json'='application/json'; '.png'='image/png'; '.jpg'='image/jpeg' };" ^
  "while ($listener.IsListening) {" ^
  "  $ctx = $listener.GetContext();" ^
  "  $reqPath = $ctx.Request.Url.LocalPath.TrimStart('/');" ^
  "  if ([string]::IsNullOrEmpty($reqPath)) { $reqPath = 'index.html' };" ^
  "  $reqPath = [System.Uri]::UnescapeDataString($reqPath);" ^
  "  $filePath = Join-Path $root $reqPath;" ^
  "  if (Test-Path $filePath -PathType Leaf) {" ^
  "    $ext = [System.IO.Path]::GetExtension($filePath).ToLower();" ^
  "    $ctx.Response.ContentType = if ($mime.ContainsKey($ext)) { $mime[$ext] } else { 'application/octet-stream' };" ^
  "    $bytes = [System.IO.File]::ReadAllBytes($filePath);" ^
  "    $ctx.Response.ContentLength64 = $bytes.Length;" ^
  "    $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length);" ^
  "  } else {" ^
  "    $ctx.Response.StatusCode = 404;" ^
  "  }" ^
  "  $ctx.Response.Close();" ^
  "}"
