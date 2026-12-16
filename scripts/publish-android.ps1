# Compatibility entry point. Both platforms always ship together.
[CmdletBinding()]
param([switch]$Publish)
& "$PSScriptRoot/publish-custom.ps1" -Publish:$Publish
