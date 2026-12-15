# push-via-gh.ps1 — schannel 环境下用 gh api 重建推送 (兼容 PS 5.1)
# 用法: powershell -ExecutionPolicy Bypass -File push-via-gh.ps1
$ErrorActionPreference = 'Stop'
Set-Location 'F:\项目文件\工作台\rss-reader'
$Repo = 'Neon088/pandora-rss-reader'
$Utf8 = [System.Text.UTF8Encoding]::new($false)
$Tmp = Join-Path $env:TEMP 'rss-push'
New-Item -ItemType Directory -Force -Path $Tmp | Out-Null

function Write-NoBom([string]$Path, [string]$Text) {
    [System.IO.File]::WriteAllText($Path, $Text, $Utf8)
}

# 手工拼 JSON, 绕开 PS5.1 ConvertTo-Json 单元素数组拆包问题
function JsonStr([string]$s) {
    $b = [System.Text.RegularExpressions.Regex]::Escape
    $escaped = $s.Replace('\', '\\').Replace('"', '\"').Replace("`n", '\n').Replace("`r", '\r').Replace("`t", '\t')
    return '"' + $escaped + '"'
}

function GhPost([string]$Route, [string]$Json) {
    $file = Join-Path $Tmp 'req.json'
    Write-NoBom $file $Json
    $out = $null
    for ($i = 1; $i -le 4; $i++) {
        $out = gh api $Route --input $file --jq '.sha'
        if ($out) { return $out.Trim() }
        Write-Host "    retry $i for $Route"
        Start-Sleep -Seconds (2 * $i)
    }
    throw "gh api $Route 4 次重试均失败"
}

# 1. 待推提交列表（时间正序）
$shas = @(git log origin/main..HEAD --reverse --format='%H')
if ($shas.Count -eq 0) { Write-Host '没有待推送提交'; exit 0 }
Write-Host "待推送 $($shas.Count) 个提交"

$remoteMain = git rev-parse origin/main
$parent = $remoteMain
$lastRemoteSha = $null

foreach ($c in $shas) {
    $subject = git log -1 --format='%s' $c
    $body    = git log -1 --format='%B' $c
    $an = git log -1 --format='%an' $c
    $ae = git log -1 --format='%ae' $c
    $ad = git log -1 --format='%aI' $c
    $cn = git log -1 --format='%cn' $c
    $ce = git log -1 --format='%ce' $c
    $cd = git log -1 --format='%cI' $c

    # 变更清单: ":oldMode newMode oldSha newSha STATUS\tpath"
    $raw = git diff-tree --no-commit-id -r $c
    $treeItems = New-Object System.Collections.Generic.List[string]
    foreach ($line in ($raw -split "`n" | Where-Object { $_ })) {
        $meta, $path = $line -split "`t", 2
        $parts = $meta -split '\s+'
        $newSha = $parts[3]
        $status = $parts[4]
        if ($status -eq 'D') {
            $treeItems.Add(('{"path":' + (JsonStr $path) + ',"sha":null}')) | Out-Null
            continue
        }
        # 上传 blob（字节来自 git 对象, 天然 LF）
        $blobFile = Join-Path $Tmp 'blob.bin'
        cmd /c "git cat-file blob $newSha > `"$blobFile`""
        $bytes = [System.IO.File]::ReadAllBytes($blobFile)
        $b64 = [System.Convert]::ToBase64String($bytes)
        $req = '{"content":"' + $b64 + '","encoding":"base64"}'
        $got = GhPost "repos/$Repo/git/blobs" $req
        if ($got -ne $newSha) { throw "blob sha 不一致 $path 本地=$newSha 远程=$got" }
        $treeItems.Add(('{"path":' + (JsonStr $path) + ',"mode":"' + $parts[1] + '","type":"blob","sha":"' + $newSha + '"}')) | Out-Null
    }

    # 建 tree
    $parentTree = git rev-parse "$parent^{tree}"
    $treeJson = '{"base_tree":"' + $parentTree + '","tree":[' + ($treeItems -join ',') + ']}'
    $treeSha = GhPost "repos/$Repo/git/trees" $treeJson

    # 建 commit
    $commitJson = '{' +
        '"message":' + (JsonStr $body) + ',' +
        '"tree":' + (JsonStr $treeSha) + ',' +
        '"parents":[' + (JsonStr $parent) + '],' +
        '"author":{"name":' + (JsonStr $an) + ',"email":' + (JsonStr $ae) + ',"date":' + (JsonStr $ad) + '},' +
        '"committer":{"name":' + (JsonStr $cn) + ',"email":' + (JsonStr $ce) + ',"date":' + (JsonStr $cd) + '}}'
    $newSha = GhPost "repos/$Repo/git/commits" $commitJson
    $same = if ($newSha -eq $c) { 'sha一致' } else { "远程$($newSha.Substring(0,8))" }
    Write-Host ("  OK {0} {1}  {2}" -f $c.Substring(0,8), $subject, $same)
    $parent = $newSha
    $lastRemoteSha = $newSha
}

# PATCH ref
$patchFile = Join-Path $Tmp 'patch.json'
Write-NoBom $patchFile ('{"sha":"' + $lastRemoteSha + '","force":false}')
$null = gh api "repos/$Repo/git/refs/heads/main" -X PATCH --input $patchFile --jq '.object.sha'
Write-Host "远程 main -> $lastRemoteSha"

# 校验 tree
$localTree = git rev-parse 'HEAD^{tree}'
$remoteTree = gh api "repos/$Repo/git/commits/$lastRemoteSha" --jq '.tree.sha'
if ($remoteTree -eq $localTree) {
    Write-Host "内容校验通过: tree $localTree 一致"
    git update-ref refs/remotes/origin/main $lastRemoteSha
    Write-Host '本地 origin/main 已同步'
} else {
    Write-Error "tree 不一致: 远程=$remoteTree 本地=$localTree"
    exit 1
}
