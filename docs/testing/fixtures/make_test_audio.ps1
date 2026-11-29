# Generate the copyright-free test recording of the audio tool with the
# Windows speech synthesizer (an English desktop voice; no French SAPI voice
# ships with Windows). Transcribed with language "fr", every passage must be
# flagged by the language guard; with "en", none.
# Usage: powershell -File make_test_audio.ps1
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$voice = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -like 'en*' } | Select-Object -First 1
$s.SelectVoice($voice.VoiceInfo.Name)
$out = Join-Path $PSScriptRoot 'markmill-test-audio.wav'
$s.SetOutputToWaveFile($out)
$p = New-Object System.Speech.Synthesis.PromptBuilder
$p.AppendText("Hello and welcome to this test of Markmill. This recording checks the transcription of an audio file from end to end.")
$p.AppendBreak([TimeSpan]::FromSeconds(2.5))
$p.AppendText("Peatlands cover a large part of the boreal region. They store a lot of carbon and they regulate the flow of water across the landscape.")
$p.AppendBreak([TimeSpan]::FromSeconds(2.5))
$p.AppendText("The application runs every model on the computer of the user, and nothing is sent to a remote server.")
$p.AppendBreak([TimeSpan]::FromSeconds(2.5))
$p.AppendText("This is the end of the test. Thank you for listening.")
$s.Speak($p)
$s.Dispose()
"voice: $($voice.VoiceInfo.Name); written $out"
