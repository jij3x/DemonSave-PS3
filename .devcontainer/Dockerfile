
FROM mcr.microsoft.com/devcontainers/base:ubuntu-24.04@sha256:d94c97dd9cacf183d0a6fd12a8e87b526e9e928307674ae9c94139139c0c6eae

ARG DEV_USER=vscode
ARG DEV_UID=1000
ARG DEV_GID=1000

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      libwebkit2gtk-4.1-dev \
      build-essential \
      curl \
      wget \
      file \
      libxdo-dev \
      libssl-dev \
      libayatana-appindicator3-dev \
      librsvg2-dev \
      zip \
      unzip \
 && rm -rf /var/lib/apt/lists/*

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ripgrep \
      jq \
      fd-find \
      tree \
      gh \
 && ln -s "$(which fdfind)" /usr/local/bin/fd \
 && rm -rf /var/lib/apt/lists/*

RUN curl -fsSL https://deb.nodesource.com/setup_24.x | bash - \
 && apt-get install -y --no-install-recommends nodejs \
 && rm -rf /var/lib/apt/lists/*

RUN mkdir -p \
      /workspaces/DemonSave-PS3/node_modules \
      /workspaces/DemonSave-PS3/target \
 && chown -R ${DEV_UID}:${DEV_GID} /workspaces

USER ${DEV_USER}
RUN curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs \
      | sh -s -- -y --profile minimal --default-toolchain stable \
 && . "$HOME/.cargo/env" \
 && rustup target add wasm32-unknown-unknown && rustup component add rust-analyzer clippy rustfmt llvm-tools-preview \
 && printf '\n. "$HOME/.cargo/env"\n' >> "$HOME/.bashrc"

ENV PATH=/home/${DEV_USER}/.cargo/bin:${PATH}

WORKDIR /workspaces/DemonSave-PS3

CMD ["sleep", "infinity"]
