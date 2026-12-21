# End-to-end smoke test of the running PromoAI API against the live database.
#
# Exercises: health, registration, login, project create/list/detail, dashboard stats,
# and confirms that video generation refuses honestly instead of faking a job.
#
# Usage:  powershell -ExecutionPolicy Bypass -File scripts/smoke-test.ps1

$ErrorActionPreference = 'Stop'
$Api = if ($env:PROMOAI_API) { $env:PROMOAI_API } else { 'http://127.0.0.1:4000' }
$Email = "smoke-$([guid]::NewGuid().ToString('N').Substring(0,8))@promoai.test"
$Password = 'Str0ngPassword'
$script:failures = 0

function Section($title) { Write-Host "`n=== $title ===" -ForegroundColor Cyan }

# Use HttpClient rather than Invoke-WebRequest: Windows PowerShell 5.1 lacks
# -SkipHttpErrorCheck, so a 4xx/5xx would throw and hide the real response body.
Add-Type -AssemblyName System.Net.Http
$script:http = New-Object System.Net.Http.HttpClient
$script:http.Timeout = [TimeSpan]::FromSeconds(60)

function Invoke-Api {
    param([string]$Method, [string]$Path, $Body, [string]$Token)
    $request = New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]$Method, "$Api$Path")
    if ($Token) { $request.Headers.Add('Authorization', "Bearer $Token") }
    if ($Body) {
        $json = $Body | ConvertTo-Json -Depth 8 -Compress
        $request.Content = New-Object System.Net.Http.StringContent($json, [System.Text.Encoding]::UTF8, 'application/json')
    }
    try {
        $response = $script:http.SendAsync($request).GetAwaiter().GetResult()
        $text = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
        $parsed = if ($text) { $text | ConvertFrom-Json } else { $null }
        return [pscustomobject]@{ Status = [int]$response.StatusCode; Json = $parsed }
    }
    catch {
        return [pscustomobject]@{ Status = 0; Json = [pscustomobject]@{ ok = $false; error = [pscustomobject]@{ message = $_.Exception.Message } } }
    }
}

function Assert($condition, $label) {
    if ($condition) { Write-Host "  PASS  $label" -ForegroundColor Green }
    else { Write-Host "  FAIL  $label" -ForegroundColor Red; $script:failures++ }
}

Section 'Health'
$health = Invoke-Api GET '/health/ready'
Assert ($health.Status -eq 200) "GET /health/ready -> $($health.Status)"
Assert ($health.Json.data.components[0].state -eq 'ok') 'database component is ok'

Section "Register $Email"
$register = Invoke-Api POST '/api/v1/auth/register' @{ email = $Email; password = $Password; name = 'Smoke Test' }
Assert ($register.Status -eq 201) "POST /auth/register -> $($register.Status)"
$token = $register.Json.data.token
Assert ([bool]$token) 'access token returned'
Assert ($register.Json.data.user.email -eq $Email) 'user echoed back'

Section 'Reject weak password'
$weak = Invoke-Api POST '/api/v1/auth/register' @{ email = "weak-$Email"; password = 'short'; name = 'X' }
Assert ($weak.Status -eq 400) "weak password -> $($weak.Status)"
Assert ($weak.Json.error.details.Count -gt 0) 'field-level validation details present'

Section 'Duplicate registration is rejected'
$dupe = Invoke-Api POST '/api/v1/auth/register' @{ email = $Email; password = $Password; name = 'Dup' }
Assert ($dupe.Status -eq 409) "duplicate email -> $($dupe.Status)"

Section 'Login'
$login = Invoke-Api POST '/api/v1/auth/login' @{ email = $Email; password = $Password }
Assert ($login.Status -eq 200) "POST /auth/login -> $($login.Status)"
$token = $login.Json.data.token

Section 'Wrong password is rejected'
$bad = Invoke-Api POST '/api/v1/auth/login' @{ email = $Email; password = 'WrongPassword1' }
Assert ($bad.Status -eq 401) "wrong password -> $($bad.Status)"

Section 'Unauthenticated access is rejected'
$anon = Invoke-Api GET '/api/v1/projects'
Assert ($anon.Status -eq 401) "GET /projects without token -> $($anon.Status)"

Section 'Create project'
$project = Invoke-Api POST '/api/v1/projects' @{ name = 'Smoke Project'; description = 'Created by smoke-test.ps1'; sourceType = 'DESCRIPTION' } -Token $token
Assert ($project.Status -eq 201) "POST /projects -> $($project.Status)"
$projectId = $project.Json.data.id
Assert ([bool]$projectId) "project id = $projectId"

Section 'List projects'
$list = Invoke-Api GET '/api/v1/projects' -Token $token
Assert ($list.Status -eq 200) "GET /projects -> $($list.Status)"
Assert ($list.Json.data.total -ge 1) "total = $($list.Json.data.total)"

Section 'Search filter'
$search = Invoke-Api GET '/api/v1/projects?search=Smoke' -Token $token
Assert ($search.Json.data.total -ge 1) 'search matched the project'

Section 'Project detail'
$detail = Invoke-Api GET "/api/v1/projects/$projectId" -Token $token
Assert ($detail.Status -eq 200) "GET /projects/{id} -> $($detail.Status)"
Assert ($detail.Json.data.name -eq 'Smoke Project') 'name matches'
Assert ($null -eq $detail.Json.data.latestAnalysis) 'no analysis exists yet (nothing fabricated)'

Section 'Update project'
$update = Invoke-Api PATCH "/api/v1/projects/$projectId" @{ name = 'Smoke Project Renamed' } -Token $token
Assert ($update.Status -eq 200) "PATCH /projects/{id} -> $($update.Status)"
Assert ($update.Json.data.name -eq 'Smoke Project Renamed') 'rename persisted'

Section 'Dashboard stats'
$stats = Invoke-Api GET '/api/v1/dashboard/stats' -Token $token
Assert ($stats.Status -eq 200) "GET /dashboard/stats -> $($stats.Status)"
Assert ($stats.Json.data.projects.total -ge 1) "projects.total = $($stats.Json.data.projects.total)"
Assert ($stats.Json.data.videos.total -eq 0) 'videos.total = 0 (no renders exist)'

Section 'Capability matrix'
$caps = Invoke-Api GET '/api/v1/system/capabilities'
Assert ($caps.Status -eq 200) "GET /system/capabilities -> $($caps.Status)"
Assert ($caps.Json.data.capabilities.videoGeneration.available -eq $true) 'videoGeneration reports the CPU compositor as available (Phase 5)'
Assert ($caps.Json.data.capabilities.videoGeneration.provider -eq 'ffmpeg-compositor') 'videoGeneration names ffmpeg-compositor'
Assert ($caps.Json.data.capabilities.videoGeneration.detail -match 'CUDA') 'videoGeneration states that generative footage needs a CUDA GPU'
Assert ($caps.Json.data.capabilities.avatarGeneration.available -eq $false) 'avatarGeneration reports unavailable'

Section 'Video job refuses honestly'
$job = Invoke-Api POST '/api/v1/videos/jobs' @{ projectId = $projectId } -Token $token
Assert ($job.Status -eq 503) "POST /videos/jobs -> $($job.Status) (expected 503)"
Assert ($job.Json.error.message -match 'not available') 'explains that generation is unavailable'
Assert ($null -eq $job.Json.data) 'no job object was fabricated'

Section 'Settings round-trip'
$settings = Invoke-Api GET '/api/v1/system/settings' -Token $token
Assert ($settings.Status -eq 200) "GET /system/settings -> $($settings.Status)"
$saved = Invoke-Api PUT '/api/v1/system/settings' @{
    executionMode = 'LOCAL'; theme = 'dark'; defaultLanguage = 'en'
    defaultAspectRatio = '9:16'; telemetryEnabled = $false
} -Token $token
Assert ($saved.Status -eq 200) "PUT /system/settings -> $($saved.Status)"
$reread = Invoke-Api GET '/api/v1/system/settings' -Token $token
Assert ($reread.Json.data.defaultAspectRatio -eq '9:16') 'settings persisted'

Section 'Archive project'
$archive = Invoke-Api DELETE "/api/v1/projects/$projectId" -Token $token
Assert ($archive.Status -eq 204) "DELETE /projects/{id} -> $($archive.Status)"
$after = Invoke-Api GET "/api/v1/projects/$projectId" -Token $token
Assert ($after.Status -eq 404) "archived project is gone -> $($after.Status)"

Write-Host ''
if ($script:failures -eq 0) {
    Write-Host 'ALL SMOKE CHECKS PASSED' -ForegroundColor Green
    exit 0
}
else {
    Write-Host "$($script:failures) SMOKE CHECK(S) FAILED" -ForegroundColor Red
    exit 1
}
