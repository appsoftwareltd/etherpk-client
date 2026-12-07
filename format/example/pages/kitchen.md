- Herbs from the [[Garden]] on the sill
  - Which herb goes in pesto? [[Flashcard]]
    - Basil
  - Mint likes ==damp== soil [[Flashcard]]

```app
<title>Herb counter</title>
<pre>
[[Pantry]] is not a link inside an app
- [ ] not a task inside an app
</pre>
<button id="pick">Pick a sprig</button> <output id="count">0</output>
<script type="module">
  let picked = 0
  document.getElementById('pick').addEventListener('click', () => {
    document.getElementById('count').textContent = String(++picked)
  })
</script>
```
