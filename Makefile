PBW := build/pebble-finland-electricity-spot-price-plugin.pbw

# Inject --vnc if PEBBLE_VNC is set
ifdef PEBBLE_VNC
VNC := --vnc
else
VNC :=
endif

# Build the plugin-only pbw
.PHONY: build
build:
	pebble build

# Clean build artifacts
.PHONY: clean
clean:
	pebble clean

# Install the plugin on the emulator
.PHONY: install_emulator
install_emulator: build
	pebble install --emulator=emery $(VNC) $(PBW)

# Install the plugin via the phone's CloudPebble connection
.PHONY: install_watch
install_watch: build
	pebble install --cloudpebble $(PBW)

# Publish to the Pebble appstore (listing from appstore/; see scripts/publish.sh)
# Needs appstore/release_notes/v<version>.txt. e.g. make publish ARGS=--is-published
.PHONY: publish
publish:
	scripts/publish.sh $(ARGS)
