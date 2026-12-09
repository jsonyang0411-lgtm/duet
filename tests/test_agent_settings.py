"""src/agent/settings.py: where the agent may send its key (the address of the model)."""

import pytest

from src.agent import settings as agent_settings


def provider(base_url):
    return agent_settings.provider_of({"agent": {"provider": {"base_url": base_url, "key_file": "k.txt"}}})


@pytest.mark.parametrize("url", ["https://api.deepseek.com", "https://api.example.test:8443/v1", "http://127.0.0.1:8080",
                                 "http://localhost:11434/v1", "http://127.0.0.1", "http://localhost"])
def test_an_https_address_and_the_local_machine_over_http_are_taken(url):
    assert provider(url)["base_url"] == url


@pytest.mark.parametrize("url", [
    "http://127.0.0.1.attacker.example", "http://127.0.0.1.attacker.example/v1", "http://127.0.0.1@attacker.example",
    "http://localhost.attacker.example", "http://localhost@attacker.example:80", "http://api.example.test", "http://10.0.0.5",
    "http://[::1]:8080", "http://0.0.0.0", "http://127.0.0.2", "http://127.0.0.1:notaport", "ftp://127.0.0.1", "127.0.0.1",
    "https://", "https:///x", "https://user:pw@api.example.test", "http://", "//127.0.0.1",
], ids=lambda u: u[:40])
def test_an_http_address_whose_host_is_not_exactly_the_local_machine_is_refused(url):
    with pytest.raises(agent_settings.SettingsError) as e:
        provider(url)
    assert "base_url" in str(e.value)
