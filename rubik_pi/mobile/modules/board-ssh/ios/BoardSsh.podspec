Pod::Spec.new do |s|
  s.name           = 'BoardSsh'
  s.version        = '1.0.0'
  s.summary        = 'Minimal SSH client for installing the RUBIK Pi field-capture service'
  s.description    = 'Password login, command execution and SFTP upload backed by NMSSH (libssh2).'
  s.license        = 'MIT'
  s.author         = 'live_ped_nav'
  s.homepage       = 'https://github.com/kimmmjh/live_ped_nav'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: 'https://github.com/kimmmjh/live_ped_nav.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  # NMSSH ships prebuilt libssh2/OpenSSL for iOS devices. Its libraries have no arm64 simulator slice,
  # so build for a physical iPhone (or an x86_64 simulator).
  s.dependency 'NMSSH', '~> 2.3'

  s.source_files = "**/*.{h,m,swift}"
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
