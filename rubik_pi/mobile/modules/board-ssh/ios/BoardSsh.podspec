Pod::Spec.new do |s|
  s.name           = 'BoardSsh'
  s.version        = '1.0.0'
  s.summary        = 'Minimal SSH client for installing the RUBIK Pi field-capture service'
  s.description    = 'Password login, command execution and SFTP upload through the shared BoardSsh engine.'
  s.license        = 'MIT'
  s.author         = 'live_ped_nav'
  s.homepage       = 'https://github.com/kimmmjh/live_ped_nav'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: 'https://github.com/kimmmjh/live_ped_nav.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.vendored_frameworks = 'generated/Boardssh.xcframework'
  s.source_files = 'BoardSshModule.swift'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
