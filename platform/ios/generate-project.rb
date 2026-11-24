require 'xcodeproj'

Dir.chdir(__dir__)
project = Xcodeproj::Project.new('Ground.xcodeproj')
target = project.new_target(:application, 'Ground', :ios, '16.0')
source = project.main_group.new_file('main.m')
target.source_build_phase.add_file_reference(source)
%w[UIKit Foundation QuartzCore Metal CoreGraphics CoreFoundation Security GameController].each do |name|
  target.add_system_framework(name)
end
target.build_configurations.each do |configuration|
  settings = configuration.build_settings
  settings['PRODUCT_BUNDLE_IDENTIFIER'] = 'ru.eye-studio.ground'
  settings['INFOPLIST_FILE'] = 'Info.plist'
  settings['CODE_SIGN_STYLE'] = 'Automatic'
  settings['TARGETED_DEVICE_FAMILY'] = '1'
  settings['ARCHS'] = 'arm64'
  settings['ENABLE_DEBUG_DYLIB'] = 'NO'
  settings['ENABLE_USER_SCRIPT_SANDBOXING'] = 'NO'
  settings['LIBRARY_SEARCH_PATHS'] = ['$(inherited)', '$(PROJECT_DIR)/build/$(PLATFORM_NAME)/lib']
  settings['OTHER_LDFLAGS'] = ['$(inherited)', '-lair_native', '-lc++', '-liconv', '-lresolv']
  settings['ASSETCATALOG_COMPILER_APPICON_NAME'] = ''
end
prepare = target.new_shell_script_build_phase('Build shared Rust engine')
prepare.shell_script = '/bin/sh "${PROJECT_DIR}/build-rust.sh"'
target.build_phases.delete(prepare)
target.build_phases.unshift(prepare)
resources = target.new_shell_script_build_phase('Bundle verified runtime assets')
resources.shell_script = <<~SH
  set -eu
  mkdir -p "${TARGET_BUILD_DIR}/${UNLOCALIZED_RESOURCES_FOLDER_PATH}"
  rm -rf "${TARGET_BUILD_DIR}/${UNLOCALIZED_RESOURCES_FOLDER_PATH}/air-runtime"
  ditto "${PROJECT_DIR}/build/${PLATFORM_NAME}/payload/air-runtime" "${TARGET_BUILD_DIR}/${UNLOCALIZED_RESOURCES_FOLDER_PATH}/air-runtime"
SH
project.save
scheme = Xcodeproj::XCScheme.new
scheme.add_build_target(target)
scheme.set_launch_target(target)
scheme.save_as(project.path, 'Ground', true)
