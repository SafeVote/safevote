module checkerProbe {
  var count: int
  action init = count' = 0
  action step = count' = 1
  val within = count >= 0 and count <= 1
  val staysZero = count == 0
}
