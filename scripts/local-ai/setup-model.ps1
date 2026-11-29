param([string]$ModelsPath = 'A:\Ollama\models')
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force -Path $ModelsPath | Out-Null
[Environment]::SetEnvironmentVariable('OLLAMA_MODELS', $ModelsPath, 'User')
$env:OLLAMA_MODELS = $ModelsPath
if (-not (Get-Command ollama -ErrorAction SilentlyContinue)) { throw 'Установите Ollama: https://ollama.com/download/windows и откройте новый PowerShell.' }
Write-Host 'Если Ollama уже запущена с другим путём моделей, закройте её через значок возле часов и запустите заново.'
$lock = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'model-lock.json') -Raw | ConvertFrom-Json
& ollama pull $lock.model
if ($LASTEXITCODE -ne 0) { throw 'Не удалось скачать модель.' }
$tags = Invoke-RestMethod -Uri 'http://127.0.0.1:11434/api/tags'
$model = $tags.models | Where-Object { $_.name -eq $lock.model } | Select-Object -First 1
if (-not $model -or -not $model.digest.StartsWith($lock.expectedManifestPrefix)) { throw 'Идентификатор модели отличается от проверенного. Не заменяем рабочую модель; проверьте версию.' }
& ollama cp $lock.model $lock.runtimeAlias
if ($LASTEXITCODE -ne 0) { throw 'Не удалось создать локальный псевдоним модели.' }
Write-Host "Модель готова. Полный идентификатор: $($model.digest)"
Write-Host 'API: http://127.0.0.1:11434. Ключ не требуется.'
