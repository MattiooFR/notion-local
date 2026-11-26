# Engineering handbook

<aside>
💡 Everything here is a convention, not a law. Change it in a pull request.

</aside>

## Local setup

```bash
git clone https://github.com/acme/app.git
cd app && npm install
npm run dev -- --port 3002
```

## Retry helper

```python
import time

def retry(fn, attempts=3, delay=0.5):
    for i in range(attempts):
        try:
            return fn()
        except Exception:
            if i == attempts - 1:
                raise
            time.sleep(delay * 2 ** i)
```

## Review checklist

- [x] Tests pass
- [x] No secrets in the diff
- [ ] Screenshots for UI changes

| Environment | URL | Deploys |
| --- | --- | --- |
| Staging | staging.acme.test | every merge |
| Production | acme.test | Tuesdays |

https://docs.github.com/en/pull-requests
