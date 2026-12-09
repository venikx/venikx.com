{
  description = "venikx.com - hackerspace";

  inputs = {
    nixpkgs.url = "github:nixos/nixpkgs/nixos-26.11";
    flake-utils.url = "github:numtide/flake-utils";
  };

  outputs =
    inputs:
    inputs.flake-utils.lib.eachDefaultSystem (
      system:
      let
        pkgs = inputs.nixpkgs.legacyPackages.${system};
        site = pkgs.buildNpmPackage {
          pname = "venikx-com";
          version = "0.0.1";
          src = ./.;

          nodejs = pkgs.nodejs_24;
          npmDeps = pkgs.importNpmLock { npmRoot = ./.; };
          npmConfigHook = pkgs.importNpmLock.npmConfigHook;

          buildPhase = ''
            npm run build
          '';

          installPhase = ''
            cp -r dist $out
          '';
        };
      in
      {
        packages.default = site;

        # Builds the site against a fixture braindump, the same way infra
        # injects the real one.
        checks.default = site.overrideAttrs {
          BRAINDUMP_DIR = ./test/braindump;
          doCheck = true;
          checkPhase = ''
            runHook preCheck
            npm test
            runHook postCheck
          '';
          doInstallCheck = true;
          installCheckPhase = ''
            pages=$out/braindump
            if ! grep -q 'href="/braindump/20250101t120000-hello/"' $pages/20250102t120000-world/index.html; then echo "World is missing its backlink from Hello"; exit 1; fi
            if [ -e $pages/20250103t120000-secret ]; then echo "private note was published"; exit 1; fi
            if grep -q 20250103t120000 $pages/20250101t120000-hello/index.html; then echo "Hello links to the private note"; exit 1; fi
          '';
        };

        devShells.default = pkgs.mkShell {
          packages = with pkgs; [
            nodejs_24
          ];

          shellHook = ''
            export PATH="$PWD/node_modules/.bin/:$PATH"
          '';
        };
      }
    );
}
