# template.html이 실행 파일 안에 들어가므로 템플릿을 고친 뒤에도 다시 빌드해야 한다.
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
go test ./...
foreach ($t in 'windows/amd64', 'linux/amd64', 'darwin/arm64', 'darwin/amd64') {
    $os, $arch = $t -split '/'
    $env:GOOS = $os; $env:GOARCH = $arch; $env:CGO_ENABLED = '0'
    $exe = if ($os -eq 'windows') { 'rendiff.exe' } else { 'rendiff' }
    go build -trimpath -ldflags '-s -w' -o "skills/rendiff/bin/$os-$arch/$exe" .
}
Remove-Item Env:GOOS, Env:GOARCH, Env:CGO_ENABLED
Get-ChildItem skills/rendiff/bin -Recurse -File | ForEach-Object { '{0,8:N0} KB  {1}' -f ($_.Length / 1KB), $_.FullName }
