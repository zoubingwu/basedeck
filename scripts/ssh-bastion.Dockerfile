FROM debian:bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends openssh-server netcat-openbsd \
  && rm -rf /var/lib/apt/lists/*

RUN useradd -m -s /bin/bash basedeck \
  && echo "basedeck:basedeck" | chpasswd \
  && mkdir -p /var/run/sshd /home/basedeck/.ssh \
  && chown -R basedeck:basedeck /home/basedeck/.ssh \
  && chmod 700 /home/basedeck/.ssh \
  && ssh-keygen -A

RUN printf '%s\n' \
  'Port 22' \
  'PasswordAuthentication yes' \
  'PubkeyAuthentication yes' \
  'PermitRootLogin no' \
  'AllowTcpForwarding yes' \
  'X11Forwarding no' \
  'UsePAM no' \
  > /etc/ssh/sshd_config.d/basedeck.conf

EXPOSE 22

CMD ["/usr/sbin/sshd", "-D", "-e"]
